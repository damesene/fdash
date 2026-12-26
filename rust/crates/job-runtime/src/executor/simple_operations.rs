//! The operations on a single item, which need no walk through a folder.

use fdash_application::ports::{
    BytesReader, FileReplacement, NewTime, RenameOptions, WriteOptions,
};
use fdash_domain::{
    DomainError, DomainErrorCode, Entry, EntryKind, EntryName, FileContent, IntendedStep,
    StepIntent, StepRef, VfsPath,
};

use super::conflict_resolver::{Decision, Taking};
use super::earlier_attempts::Begun;
use super::edit_content::write_all;
use super::execution_state::{ExecutionState, SkipReason, StepPaths};
use super::item_steps::{invalid_target, may_hold_items};
use super::resumed_step::{Remaining, remaining_of};
use super::same_contents::has_content;
use super::scanner::look_up;
use super::step_window::{PlacedTarget, PreparedStep, StepAction, Tally};
use super::temporary_file::{make_temporary, remove_temporary};
use super::types::WhenCancelled;

impl<'p> StepPaths<'p> {
    pub(super) fn only_target(target: &'p VfsPath) -> Self {
        Self {
            source: None,
            target: Some(target),
        }
    }

    fn only_source(source: &'p VfsPath) -> Self {
        Self {
            source: Some(source),
            target: None,
        }
    }
}

impl ExecutionState<'_> {
    /// Creates a folder; one that already exists as a folder counts as done (a resumed job).
    pub(super) fn make_folder(&mut self, index: usize, path: &VfsPath) -> Result<(), DomainError> {
        let started = self.start_step(index, &StepRef::new(index, &[]), Some(path), None);
        let paths = StepPaths::only_target(path);
        let existing = self.stat(path);
        if !existing.is_ok_and(|existing| existing.kind == EntryKind::Directory) {
            let made = self.provider(path);
            let made = made.and_then(|provider| provider.mkdir(path, None));
            made.inspect_err(|error| self.fail_step(&started, paths, error))?;
        }
        self.finish_step(&started, paths, 0);
        Ok(())
    }

    /// Renames an item in place; to another case of its own name is no conflict. A source that is gone
    /// counts as done only when an earlier attempt recorded this rename and its item is found under
    /// the new name (`remaining_of`).
    pub(super) fn rename_item(
        &mut self,
        index: usize,
        path: &VfsPath,
        new_name: &EntryName,
    ) -> Result<(), DomainError> {
        let step_ref = StepRef::new(index, &[]);
        let parent = path.parent().ok_or_else(|| invalid_target(path))?;
        let to = parent.child(new_name);
        self.settle(path)?;
        self.settle(&to)?;
        let mut source = self.stat(path);
        self.settle_items_in(&mut source)?;
        if let Some(begun @ Begun { target, .. }) = self.begun_before(&step_ref)
            && let Ok(Remaining::Done | Remaining::Other) =
                remaining_of(self, &step_ref, begun, &source, Taking::Rename)
        {
            if source.is_ok() {
                self.leave_other(&step_ref, path, target);
            }
            let started = self.start_step(index, &step_ref, Some(path), None);
            self.finish_step(&started, StepPaths::between(path, target), 0);
            return Ok(());
        }
        let decided = source.and_then(|source| {
            let decision = self.decide(&source, &to, Taking::Rename)?;
            Ok((source, decision))
        });
        let paths = StepPaths::between(path, &to);
        let (source, decision) = match decided {
            Ok(decided) => decided,
            Err(error) => {
                let started = self.start_step(index, &step_ref, Some(path), None);
                self.fail_step(&started, paths, &error);
                return Err(error);
            }
        };
        let destination = match decision {
            Decision::Write(destination) => *destination,
            Decision::Skip(reason) => {
                let started = self.start_step(index, &step_ref, Some(path), None);
                self.skip_step(&started, paths, reason);
                self.progress.add_items(1);
                return Ok(());
            }
        };
        let goes_alone =
            may_hold_items(&source) || destination.existing.as_ref().is_some_and(may_hold_items);
        let step = PreparedStep {
            operation_index: index,
            step_ref,
            source,
            target: PlacedTarget {
                to: destination.to,
                asked: to,
                overwrite: destination.overwrite,
            },
            replaced: destination.existing,
            tally: Tally::default(),
            action: StepAction::Rename,
            removes_source: false,
        };
        self.add_whole_step(step, goes_alone)
    }

    /// Deletes an item and everything below it, one item at a time so it can be cancelled and shows
    /// progress; links are removed, never followed. Permanent in v1. A missing item counts as done.
    /// One that an earlier step did not take stays (`KeptSources`).
    /// `after_others`: a step of another kind ran before, and it must be recorded as ended before its
    /// result may be deleted (a resumed job would look for it). Answers whether the delete was recorded
    /// before it began, which stores the reports of the steps before too.
    pub(super) fn delete_item(
        &mut self,
        index: usize,
        path: &VfsPath,
        after_others: bool,
    ) -> Result<bool, DomainError> {
        let step_ref = StepRef::new(index, &[]);
        let paths = StepPaths::only_source(path);
        // One that is gone already was deleted by an attempt that could not report it.
        if self.kept.has(path) && !self.is_missing(path) && self.must_keep(path) {
            let started = self.start_step(index, &step_ref, Some(path), None);
            self.skip_step(&started, paths, SkipReason::Kept);
            self.progress.add_items(1);
            return Ok(false);
        }
        let source = after_others.then(|| self.stat(path).ok()).flatten();
        if let Some(source) = &source {
            let step = IntendedStep {
                operation_index: index,
                step_ref: step_ref.clone(),
                source: path.clone(),
                target: path.clone(),
                intent: StepIntent::new(source, None, self.input.clock.now()),
            };
            // A cancelled job ends below, before anything is deleted.
            let reporter = self.input.reporter;
            reporter.steps_intended(&[step], WhenCancelled::GiveUp);
        }
        let started = self.start_step(index, &step_ref, Some(path), None);
        let deleted = self.delete_tree(path, None);
        deleted.inspect_err(|error| self.fail_step(&started, paths, error))?;
        self.record_done(&started, paths, 0);
        Ok(source.is_some())
    }

    fn is_missing(&self, path: &VfsPath) -> bool {
        let found = self.stat(path);
        found.is_err_and(|error| error.code == DomainErrorCode::NotFound)
    }

    fn delete_tree(&mut self, path: &VfsPath, listed: Option<Entry>) -> Result<(), DomainError> {
        self.check_cancelled()?;
        let entry = match look_up(self, path, listed) {
            Err(error) if error.code == DomainErrorCode::NotFound => return Ok(()),
            entry => entry?,
        };
        if entry.kind == EntryKind::Directory {
            for child in self.list(path)? {
                let path = child.path.clone();
                self.delete_tree(&path, Some(child))?;
            }
        }
        let provider = self.provider(path)?;
        self.progress.current(Some(path));
        match provider.remove(path, false) {
            Err(error) if error.code == DomainErrorCode::NotFound => {}
            removed => removed?,
        }
        self.progress.add_items(1);
        Ok(())
    }

    /// Writes a small file from the plan (`WriteFile`), through a partial file like a copy.
    pub(super) fn write_small_file(
        &mut self,
        index: usize,
        path: &VfsPath,
        content: &FileContent,
    ) -> Result<(), DomainError> {
        let step_ref = StepRef::new(index, &[]);
        let bytes = u64::try_from(content.len()).unwrap_or(u64::MAX);
        if let Some(Begun { target, intent }) = self.begun_before(&step_ref)
            && let Ok(written) = self.stat(target)
            && intent.has_landed(Some(&written), None)
            && has_content(self.input, &written, content)?
        {
            let started = self.start_step(index, &step_ref, Some(path), None);
            self.progress.add_bytes(bytes);
            self.finish_step(&started, StepPaths::only_target(target), bytes);
            return Ok(());
        }
        // The time is set on the file too, so a resumed job recognises it.
        let file = new_file(path, Some(bytes), self.input.clock.now());
        let destination = match self.decide(&file, path, Taking::Content)? {
            Decision::Write(destination) => *destination,
            Decision::Skip(reason) => {
                let started = self.start_step(index, &step_ref, Some(path), None);
                self.skip_step(&started, StepPaths::only_target(path), reason);
                self.progress.add_items(1);
                return Ok(());
            }
        };
        let target = &destination.to;
        self.intend(&[IntendedStep {
            operation_index: index,
            step_ref: step_ref.clone(),
            source: path.clone(),
            target: target.clone(),
            intent: StepIntent::new(&file, destination.existing.as_ref(), self.input.clock.now()),
        }])?;
        let started = self.start_step(index, &step_ref, Some(path), Some(target));
        let provider = self.provider(target)?;
        let partial = started.partial.as_ref();
        let partial = partial.ok_or_else(|| invalid_target(target))?;
        let options = WriteOptions {
            signal: Some(self.input.signal.clone()),
            mtime_ms: Some(file.mtime_ms),
            ..WriteOptions::default()
        };
        let replaced = destination.existing.as_ref();
        let old = replaced.and_then(|existing| self.open_replaced(existing));
        let renamed = if let Some(old) = old {
            let time = NewTime::At(file.mtime_ms);
            let made = self.make_new_version(old, partial, time, |state, file| {
                write_all(state, file, content.as_bytes())
            });
            made.and_then(|new| self.put_new_version(new, target))
        } else {
            let written = make_temporary(&*provider, partial, || {
                let mut data = BytesReader::new(content.to_vec());
                provider.write(partial, &mut data, &options)
            });
            self.progress.add_bytes(bytes);
            written.and_then(|()| {
                let options = RenameOptions {
                    overwrite: destination.overwrite,
                    confine_to: None,
                };
                provider.rename(partial, target, &options)
            })
        };
        let paths = StepPaths::only_target(target);
        if let Err(error) = renamed {
            remove_temporary(&*provider, partial);
            self.fail_step(&started, paths, &error);
            return Err(error);
        }
        self.finish_step(&started, paths, bytes);
        Ok(())
    }
}

impl ExecutionState<'_> {
    /// The file that a written one replaces, to take over what it has besides its content. One that cannot be
    /// opened for that is replaced all the same, as the user decided, and loses it.
    fn open_replaced(&mut self, existing: &Entry) -> Option<Box<dyn FileReplacement>> {
        if existing.kind != EntryKind::File {
            return None;
        }
        let provider = self.provider(&existing.path).ok()?;
        let opened = provider.open_to_replace(&existing.path).ok();
        if opened.is_none() {
            let message = "Written anew, without the permissions and attributes of the old file";
            self.warn(message, &existing.path);
        }
        opened
    }
}

/// A file as it will be at `path`.
pub(super) fn new_file(path: &VfsPath, size: Option<u64>, mtime_ms: i64) -> Entry {
    Entry {
        path: path.clone(),
        kind: EntryKind::File,
        size,
        mtime_ms,
        mode: None,
        is_hidden: false,
        symlink: None,
        child_count: None,
        identity: None,
        born: None,
        born_uncertain: false,
        links: None,
    }
}
