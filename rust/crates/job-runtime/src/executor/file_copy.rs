//! Copies a file through a temporary one that is renamed to the target, and removes the source of a move.

use fdash_application::ports::{RenameOptions, WriteOptions};
use fdash_domain::{
    DomainError, DomainErrorCode, Entry, EntryKind, ItemMark, VfsPath, is_same_item,
};

use super::byte_readers::Counted;
use super::execution_state::ExecutionState;
use super::same_contents::{Comparison, READ_ALL, compare_contents};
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

    /// Removes the source of a move that copied, as the last step, and answers the copy. The source is kept when it is the copy
    /// itself (two mounts lead to one item, `CYCLE`), when it changed since the copy began, or when the
    /// copy differs. `compared`: for a copy made by an earlier attempt, both items (the source,
    /// the copy) as they were when their contents were found to be the same.
    pub(super) fn remove_copied_source(
        &self,
        entry: &Entry,
        target: &VfsPath,
        compared: Option<(&Entry, &Entry)>,
    ) -> Result<Entry, DomainError> {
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
        match self.verify_copy(&source, &copy, compared)? {
            Comparison::Same => {}
            Comparison::Different => {
                let message = "The copy differs from the source; the source was kept";
                return Err(kept(message, target, "verifyFailed"));
            }
            Comparison::Unreadable(error) => return Err(error),
        }
        self.provider(&entry.path)?.remove(&entry.path, false)?;
        Ok(copy)
    }

    /// The copy has the same size, and the same checksum when configured. One made by an earlier
    /// attempt must hold the same whatever the setting: it was `compared` before, and is again when one
    /// of the two changed or was replaced since.
    fn verify_copy(
        &self,
        source: &Entry,
        copy: &Entry,
        compared: Option<(&Entry, &Entry)>,
    ) -> Result<Comparison, DomainError> {
        let is_known = if let Some(compared) = compared {
            is_same_item(compared.0, source) && is_same_item(compared.1, copy)
        } else {
            source.kind != EntryKind::File
                || source.size == copy.size && !self.input.verify_checksum
        };
        if is_known {
            return Ok(Comparison::Same);
        }
        compare_contents(self.input, source, copy)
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
