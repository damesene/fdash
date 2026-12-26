//! Puts a new version of a file in its place, for an edit and for a written file.

use std::collections::BTreeMap;

use fdash_application::ports::{FileReplacement, NewTime, NotCarried};
use fdash_domain::{DomainError, VfsPath};

use super::execution_state::ExecutionState;
use super::temporary_file::make_temporary;

/// What new versions could not take over from the old files: how many files, and the first of them.
pub(super) type LostParts = BTreeMap<NotCarried, (u64, VfsPath)>;

impl ExecutionState<'_> {
    /// Writes the new version of `path` to `partial` with `write`, and lets it take the place of the old file
    /// once it is on the disk and compared. On a failure `partial` is removed and the old file is as it was.
    pub(super) fn replace_file(
        &mut self,
        mut file: Box<dyn FileReplacement>,
        path: &VfsPath,
        partial: &VfsPath,
        time: NewTime,
        write: impl FnOnce(&mut Self, &mut dyn FileReplacement) -> Result<(), DomainError>,
    ) -> Result<(), DomainError> {
        let provider = self.provider(partial)?;
        make_temporary(&*provider, partial, || file.begin(partial))?;
        write(self, &mut *file)?;
        let lost = file.seal(time, self.input.signal)?;
        self.check_cancelled()?;
        file.put_in_place()?;
        for part in lost {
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
