//! Whether two paths lead to one folder, without trusting file numbers.

use std::collections::HashMap;

use fdash_application::ports::{BytesReader, WriteOptions};
use fdash_domain::{DomainError, DomainErrorCode, EntryName, VfsPath};

use super::conflict_resolver::onto_itself;
use super::execution_state::ExecutionState;
use super::step_window::PlacedTarget;
use super::temporary_file::{make_temporary, remove_temporary};

/// Tells whether two paths lead to one folder without trusting file numbers: an overlay or pooled
/// mount and its member folder, or one share mounted twice, give one item different numbers, and some
/// filesystems give none. A temporary file made in one folder and found in the other proves that they
/// are one. Its name was never used before, so no cached lookup or listing can hide it; it is looked
/// up by name, because a cached listing may be older. For whole folders see `FolderMarkers`.
#[derive(Debug, Default)]
pub(super) struct FolderViews {
    /// Answers for pairs of folders, so many files between two folders cost one lookup.
    pairs: HashMap<(VfsPath, VfsPath), bool>,
}

impl ExecutionState<'_> {
    /// Refuses to put `source` onto itself (`CYCLE`). Call it when the temporary file `partial` stands
    /// beside the target and before it is renamed over the target.
    pub(super) fn refuse_onto_itself(
        &mut self,
        source: &VfsPath,
        target: &PlacedTarget,
        partial: &VfsPath,
    ) -> Result<(), DomainError> {
        // Nothing is written into a mounted archive, so its items are never the target.
        if source.mount().is_some() {
            return Ok(());
        }
        let (Some(folder), Some(partial_folder), Some(partial_name)) =
            (source.parent(), partial.parent(), partial.name())
        else {
            return Ok(());
        };
        let pair = (folder.clone(), partial_folder);
        let is_one = match self.views.pairs.get(&pair) {
            Some(true) => true,
            // A pooled mount may put every file on another disk, so an answer holds only for new names.
            Some(false) if !target.overwrite => false,
            _ => self.holds(&folder, partial_name)?,
        };
        self.views.pairs.insert(pair, is_one);
        if !is_one {
            return Ok(());
        }
        if source.name() == target.asked.name() || source.name() == target.to.name() {
            return Err(onto_itself(source, &target.to));
        }
        self.refuse_other_case(&folder, source, &target.to)
    }

    /// In one folder: another name that is there but not listed is the source under another case.
    fn refuse_other_case(
        &self,
        folder: &VfsPath,
        source: &VfsPath,
        to: &VfsPath,
    ) -> Result<(), DomainError> {
        let Some(name) = to.name() else {
            return Ok(());
        };
        if !self.holds(folder, name)? {
            return Ok(());
        }
        let listed = self.list(folder)?;
        if listed.iter().any(|entry| entry.path.name() == Some(name)) {
            return Ok(());
        }
        Err(onto_itself(source, to))
    }

    /// Before the source of a copy made by an earlier attempt goes: the copy must not be the source.
    /// `partial` is made for that question alone.
    pub(super) fn refuse_copy_that_is_its_source(
        &mut self,
        source: &VfsPath,
        target: &PlacedTarget,
        partial: &VfsPath,
    ) -> Result<(), DomainError> {
        self.make_empty(partial)?;
        let refused = self.refuse_onto_itself(source, target, partial);
        remove_temporary(&*self.provider(partial)?, partial);
        refused
    }

    /// Makes an empty temporary file.
    pub(super) fn make_empty(&self, path: &VfsPath) -> Result<(), DomainError> {
        let provider = self.provider(path)?;
        make_temporary(&*provider, path, || {
            let mut nothing = BytesReader::new(Vec::new());
            provider.write(path, &mut nothing, &WriteOptions::default())
        })
    }

    /// Whether `folder` has an item `name`, looked up by name: a cached listing may be older.
    pub(super) fn holds(&self, folder: &VfsPath, name: &EntryName) -> Result<bool, DomainError> {
        match self.stat(&folder.child(name)) {
            Ok(_) => Ok(true),
            Err(error) if error.code == DomainErrorCode::NotFound => Ok(false),
            Err(error) => Err(error),
        }
    }
}
