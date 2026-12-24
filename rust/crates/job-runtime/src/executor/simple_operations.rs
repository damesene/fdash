//! Counterpart of `packages/job-runtime/src/executor/simple-operations.ts`.

use fdash_application::ports::{BytesReader, RenameOptions, WriteOptions};
use fdash_domain::{
    DomainError, DomainErrorCode, Entry, EntryKind, EntryName, FileContent, IntendedStep,
    StepIntent, StepRef, VfsPath,
};

use super::conflict_resolver::Taking;
use super::earlier_attempts::Begun;
use super::execution_state::{ExecutionState, StepPaths};
use super::item_steps::invalid_target;
use super::resumed_step::{Remaining, remaining_of};
use super::same_contents::has_content;
use super::scanner::look_up;
use super::step_window::{PlacedTarget, PreparedStep, StepAction, Tally};
use super::temporary_file::{make_temporary, remove_temporary};

impl<'p> StepPaths<'p> {
    fn only_target(target: &'p VfsPath) -> Self {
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
        let source = self.stat(path);
        if let Some(Begun { target, intent }) = self.begun_before(&step_ref)
            && let Ok(Remaining::Done) = remaining_of(self, target, intent, &source)
        {
            let started = self.start_step(index, &step_ref, Some(path), None);
            self.finish_step(&started, StepPaths::between(path, target), 0);
            return Ok(());
        }
        let decided = source.and_then(|source| {
            let destination = self.destination(&source, &to, Taking::Rename)?;
            Ok((source, destination))
        });
        let paths = StepPaths::between(path, &to);
        let (source, destination) = match decided {
            Ok(decided) => decided,
            Err(error) => {
                let started = self.start_step(index, &step_ref, Some(path), None);
                self.fail_step(&started, paths, &error);
                return Err(error);
            }
        };
        let Some(destination) = destination else {
            let started = self.start_step(index, &step_ref, Some(path), None);
            self.skip_step(&started, paths);
            self.progress.add_items(1);
            return Ok(());
        };
        let is_folder = source.kind == EntryKind::Directory;
        self.add_step(PreparedStep {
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
        })?;
        // The paths below a folder change with it, so nothing may be decided about them before.
        if is_folder {
            return self.run_steps();
        }
        Ok(())
    }

    /// Deletes an item and everything below it, one item at a time so it can be cancelled and shows
    /// progress; links are removed, never followed. Permanent in v1. A missing item counts as done.
    /// `after_others`: a step of another kind ran before, and it must be recorded as ended before its
    /// result may be deleted (a resumed job would look for it).
    pub(super) fn delete_item(
        &mut self,
        index: usize,
        path: &VfsPath,
        after_others: bool,
    ) -> Result<(), DomainError> {
        let step_ref = StepRef::new(index, &[]);
        if after_others && let Ok(source) = self.stat(path) {
            // A cancelled job ends below, before anything is deleted.
            self.input.reporter.steps_intended(&[IntendedStep {
                operation_index: index,
                step_ref: step_ref.clone(),
                source: path.clone(),
                target: path.clone(),
                intent: StepIntent::new(&source, None),
            }]);
        }
        let started = self.start_step(index, &step_ref, Some(path), None);
        let paths = StepPaths::only_source(path);
        let deleted = self.delete_tree(path, None);
        deleted.inspect_err(|error| self.fail_step(&started, paths, error))?;
        self.record_done(&started, paths, 0);
        Ok(())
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
            && has_content(self, &written, content)?
        {
            let started = self.start_step(index, &step_ref, Some(path), None);
            self.progress.add_bytes(bytes);
            self.finish_step(&started, StepPaths::only_target(target), bytes);
            return Ok(());
        }
        // The time is set on the file too, so a resumed job recognises it.
        let file = new_file(path, Some(bytes), self.input.clock.now());
        let Some(destination) = self.destination(&file, path, Taking::Content)? else {
            let started = self.start_step(index, &step_ref, Some(path), None);
            self.skip_step(&started, StepPaths::only_target(path));
            self.progress.add_items(1);
            return Ok(());
        };
        let target = &destination.to;
        self.intend(&[IntendedStep {
            operation_index: index,
            step_ref: step_ref.clone(),
            source: path.clone(),
            target: target.clone(),
            intent: StepIntent::new(&file, destination.existing.as_ref()),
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
        let written = make_temporary(&*provider, partial, || {
            let mut data = BytesReader::new(content.to_vec());
            provider.write(partial, &mut data, &options)
        });
        let renamed = written.and_then(|()| {
            let options = RenameOptions {
                overwrite: destination.overwrite,
                confine_to: None,
            };
            provider.rename(partial, target, &options)
        });
        let paths = StepPaths::only_target(target);
        if let Err(error) = renamed {
            remove_temporary(&*provider, partial);
            self.fail_step(&started, paths, &error);
            return Err(error);
        }
        self.progress.add_bytes(bytes);
        self.finish_step(&started, paths, bytes);
        Ok(())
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
    }
}
