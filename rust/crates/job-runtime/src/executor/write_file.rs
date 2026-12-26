//! The file that a plan writes with its whole content.

use fdash_application::ports::{
    BytesReader, FileReplacement, NewTime, RenameOptions, WriteOptions,
};
use fdash_domain::{
    DomainError, DomainErrorCode, Entry, EntryKind, FileContent, IntendedStep, ItemMark,
    StepIntent, StepRef, VfsPath,
};

use super::conflict_resolver::{Decision, Taking};
use super::earlier_attempts::Begun;
use super::edit_content::write_all;
use super::execution_state::{ExecutionState, StepPaths};
use super::item_steps::invalid_target;
use super::same_contents::has_content;
use super::simple_operations::new_file;
use super::temporary_file::{make_temporary, remove_temporary};

/// What is written where.
#[derive(Debug)]
struct Writing<'w> {
    bytes: &'w [u8],
    mtime_ms: i64,
    partial: &'w VfsPath,
    target: &'w VfsPath,
    overwrite: bool,
}

impl ExecutionState<'_> {
    /// Writes a small file from the plan (`WriteFile`), through a partial file like a copy. Its content is all in
    /// the plan, so writing it a second time makes the same file: a resumed job that does not recognise what
    /// it wrote (the file it replaced had the same size and time) may do that.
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
            let paths = StepPaths::only_target(target).made(Some(&written));
            self.finish_step(&started, paths, bytes);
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
        let old = destination.existing.as_ref();
        let old = old.and_then(|existing| self.open_replaced(existing));
        let writing = Writing {
            bytes: content.as_bytes(),
            mtime_ms: file.mtime_ms,
            partial,
            target,
            overwrite: destination.overwrite,
        };
        let written = self.write_over(old, &writing);
        let paths = StepPaths::only_target(target);
        if let Err(error) = written {
            remove_temporary(&*provider, partial);
            self.fail_step(&started, paths, &error);
            return Err(error);
        }
        // Another file that got the name in this moment is not what the step made.
        let made = self.stat(target).ok();
        let made = made.filter(|made| ItemMark::of(&file).looks_like(made));
        self.finish_step(&started, paths.made(made.as_ref()), bytes);
        Ok(())
    }

    /// The file that a written one replaces, to take over what it has besides its content.
    fn open_replaced(&mut self, existing: &Entry) -> Option<Box<dyn FileReplacement>> {
        if existing.kind != EntryKind::File {
            return None;
        }
        let provider = self.provider(&existing.path).ok()?;
        let opened = provider.open_to_replace(&existing.path).ok();
        if opened.is_none() {
            self.warn_written_anew(&existing.path);
        }
        opened
    }

    /// The user decided that the old file goes, so one that cannot be opened, or whose permissions cannot be
    /// taken over, is replaced all the same.
    fn warn_written_anew(&mut self, path: &VfsPath) {
        let message = "Written anew, without the permissions and attributes of the old file";
        self.warn(message, path);
    }

    /// Writes the file, as a new version of `old` where that is possible.
    fn write_over(
        &mut self,
        old: Option<Box<dyn FileReplacement>>,
        writing: &Writing<'_>,
    ) -> Result<(), DomainError> {
        let mut is_counted = false;
        if let Some(old) = old {
            let time = NewTime::At(writing.mtime_ms);
            let made = self.make_new_version(old, writing.partial, time, |state, file| {
                write_all(state, file, writing.bytes)?;
                is_counted = true;
                Ok(())
            });
            match made {
                Err(error)
                    if matches!(
                        error.code,
                        DomainErrorCode::PermissionDenied | DomainErrorCode::Unsupported
                    ) =>
                {
                    self.warn_written_anew(writing.target);
                }
                made => return self.put_new_version(made?, writing.target),
            }
        }
        let provider = self.provider(writing.target)?;
        make_temporary(&*provider, writing.partial, || {
            let mut data = BytesReader::new(writing.bytes.to_vec());
            let options = WriteOptions {
                signal: Some(self.input.signal.clone()),
                mtime_ms: Some(writing.mtime_ms),
                ..WriteOptions::default()
            };
            provider.write(writing.partial, &mut data, &options)
        })?;
        if !is_counted {
            let bytes = u64::try_from(writing.bytes.len()).unwrap_or(u64::MAX);
            self.progress.add_bytes(bytes);
        }
        let options = RenameOptions {
            overwrite: writing.overwrite,
            confine_to: None,
        };
        provider.rename(writing.partial, writing.target, &options)
    }
}
