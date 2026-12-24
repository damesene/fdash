//! Counterpart of `packages/job-runtime/src/executor/file-copy.ts`.

use fdash_application::ports::{RenameOptions, WriteOptions};
use fdash_domain::{DomainError, DomainErrorCode, Entry, EntryKind, ItemMark, VfsPath};

use super::byte_readers::Counted;
use super::execution_state::ExecutionState;
use super::same_contents::{READ_ALL, same_contents};
use super::step_window::{PlacedTarget, PreparedStep};
use super::temporary_file::{make_temporary, remove_temporary};

impl ExecutionState<'_> {
    /// Copies the step's file into `partial`, then renames it to its target; on failure the partial is
    /// removed. The copy gets the time and mode of the file as it was opened, which may have changed
    /// since it was looked up.
    pub(super) fn copy_file(
        &mut self,
        step: &PreparedStep,
        partial: &VfsPath,
    ) -> Result<(), DomainError> {
        let source = &step.source;
        let signal = self.input.signal;
        let destination = self.provider(&step.target.to)?;
        let mut content = self.provider(&source.path)?.read(&source.path, READ_ALL)?;
        let mut file = source.clone();
        if let Some(opened) = content.opened {
            file.size = Some(opened.size);
            file.mtime_ms = opened.mtime_ms;
            file.mode = opened.mode.or(file.mode);
        }
        if !ItemMark::of(source).is_unchanged(&file) {
            self.amend(step, &file)?;
        }
        let options = WriteOptions {
            signal: Some(signal.clone()),
            mtime_ms: Some(file.mtime_ms),
            mode: file.mode,
            ..WriteOptions::default()
        };
        let progress = &mut self.progress;
        let mut data = Counted::new(&mut *content.data, signal, |bytes| {
            progress.add_bytes(bytes);
        });
        make_temporary(&*destination, partial, || {
            destination.write(partial, &mut data, &options)
        })?;
        // Closed before anything is renamed or removed.
        drop(content);
        self.put_in_place(&source.path, partial, &step.target)
    }

    /// Renames the finished temporary file to its target, unless that is the source itself. On a
    /// failure it is removed, and what is at the target stays as it was.
    pub(super) fn put_in_place(
        &mut self,
        source: &VfsPath,
        partial: &VfsPath,
        target: &PlacedTarget,
    ) -> Result<(), DomainError> {
        let provider = self.provider(&target.to)?;
        let options = RenameOptions {
            overwrite: target.overwrite,
            confine_to: None,
        };
        let placed = self
            .refuse_onto_itself(source, target, partial)
            .and_then(|()| provider.rename(partial, &target.to, &options));
        if placed.is_err() {
            remove_temporary(&*provider, partial);
        }
        placed
    }

    /// Removes the source of a move that copied, as the last step. It is kept when it is the copy
    /// itself (two mounts lead to one item, `CYCLE`), when it changed since the copy began, or when the
    /// copy differs. `compared` is a copy made by an earlier attempt, as it was when its contents were
    /// found to be those of the source.
    pub(super) fn remove_copied_source(
        &self,
        entry: &Entry,
        target: &VfsPath,
        compared: Option<&Entry>,
    ) -> Result<(), DomainError> {
        let source = self.stat(&entry.path)?;
        let copy = self.stat(target)?;
        if source.identity.is_some() && source.identity == copy.identity {
            let message = "The item cannot be moved onto itself";
            return Err(cycle(message, &entry.path, target));
        }
        if !ItemMark::of(entry).is_unchanged(&source) {
            let message = "The source changed while it was moved; it was kept";
            return Err(kept(message, &entry.path, "sourceChanged"));
        }
        if !self.is_verified(&source, &copy, compared)? {
            let message = "The copy differs from the source; the source was kept";
            return Err(kept(message, target, "verifyFailed"));
        }
        self.provider(&entry.path)?.remove(&entry.path, false)
    }

    /// The copy has the same size, and the same checksum when configured. One made by an earlier
    /// attempt must hold the same whatever the setting: it was `compared` before, and is again when it
    /// changed since.
    fn is_verified(
        &self,
        source: &Entry,
        copy: &Entry,
        compared: Option<&Entry>,
    ) -> Result<bool, DomainError> {
        let is_known = if let Some(compared) = compared {
            compared.identity == copy.identity && ItemMark::of(compared).is_unchanged(copy)
        } else {
            source.kind != EntryKind::File
                || source.size == copy.size && !self.input.verify_checksum
        };
        if is_known {
            return Ok(true);
        }
        same_contents(self, source, copy)
    }
}

/// The error of an item that would go into or onto itself.
pub(super) fn cycle(message: &str, from: &VfsPath, to: &VfsPath) -> DomainError {
    DomainError::new(DomainErrorCode::Cycle, message).with_details([
        ("from", from.to_string().into()),
        ("to", to.to_string().into()),
    ])
}

fn kept(message: &str, path: &VfsPath, reason: &str) -> DomainError {
    DomainError::new(DomainErrorCode::IoError, message)
        .with_details([("path", path.to_string().into()), ("reason", reason.into())])
}
