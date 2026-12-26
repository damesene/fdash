//! Puts a new version of a file in its place, for an edit and for a written file.

use std::collections::BTreeMap;

use fdash_application::ports::{FileReplacement, NewTime, NotCarried};
use fdash_domain::{DomainError, Sha256Sum, VfsPath};
use sha2::{Digest as _, Sha256};

use super::execution_state::ExecutionState;
use super::temporary_file::make_temporary;

/// What new versions could not take over from the old files: how many files, and the first of them.
pub(super) type LostParts = BTreeMap<NotCarried, (u64, VfsPath)>;

/// The new version of a file while its content is written.
#[derive(Debug)]
pub(super) struct NewContent {
    file: Box<dyn FileReplacement>,
    hash: Sha256,
}

impl NewContent {
    pub(super) fn write(&mut self, bytes: &[u8]) -> Result<(), DomainError> {
        self.hash.update(bytes);
        self.file.write(bytes)
    }

    pub(super) fn read_original(
        &self,
        buffer: &mut [u8],
        position: u64,
    ) -> Result<usize, DomainError> {
        self.file.read_original(buffer, position)
    }
}

/// A new version that is complete, on the disk and compared. Dropped, it is removed, and the old file stays.
#[derive(Debug)]
pub(super) struct ReadyVersion {
    file: Box<dyn FileReplacement>,
    lost: Vec<NotCarried>,
    /// Of its whole content.
    pub(super) sha256: Sha256Sum,
}

impl ExecutionState<'_> {
    /// Writes the new version of a file to `partial` with `write`. On a failure `partial` is removed; the old file
    /// stays as it is in any case.
    pub(super) fn make_new_version(
        &mut self,
        mut file: Box<dyn FileReplacement>,
        partial: &VfsPath,
        time: NewTime,
        write: impl FnOnce(&mut Self, &mut NewContent) -> Result<(), DomainError>,
    ) -> Result<ReadyVersion, DomainError> {
        let provider = self.provider(partial)?;
        make_temporary(&*provider, partial, || file.begin(partial))?;
        let hash = Sha256::new();
        let mut content = NewContent { file, hash };
        write(self, &mut content)?;
        let NewContent { mut file, hash } = content;
        let lost = file.seal(time, self.input.signal)?;
        self.check_cancelled()?;
        Ok(ReadyVersion {
            file,
            lost,
            sha256: hash.finalize().into(),
        })
    }

    /// Lets the new version take the place of the file at `path`.
    pub(super) fn put_new_version(
        &mut self,
        new: ReadyVersion,
        path: &VfsPath,
    ) -> Result<(), DomainError> {
        new.file.put_in_place()?;
        for part in new.lost {
            let files = self.lost_parts.entry(part);
            files.or_insert_with(|| (0, path.clone())).0 += 1;
        }
        Ok(())
    }

    /// Tells once for each kind of thing what the new files do not have.
    pub(super) fn tell_lost_parts(&mut self) {
        for (part, (files, first)) in std::mem::take(&mut self.lost_parts) {
            let others = match files {
                0 | 1 => String::new(),
                2 => " (and 1 more file)".to_owned(),
                files => format!(" (and {} more files)", files.saturating_sub(1)),
            };
            let part = part.as_str();
            let message =
                format!("The new version of the file has not {part} of the old one{others}");
            self.warn(&message, &first);
        }
    }
}
