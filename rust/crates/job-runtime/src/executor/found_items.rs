//! Looks up items, and lists their folder instead when many are asked for.

use std::collections::HashMap;

use fdash_domain::{DomainError, DomainErrorCode, Entry, EntryKind, EntryName, VfsPath};

use super::execution_state::ExecutionState;

/// What a lookup found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Found {
    Item(Entry),
    Missing,
    /// It failed for another reason than that nothing is there.
    Unknown,
}

/// Lookups in one folder after which it is listed instead.
const LOOKUPS_BEFORE_LISTING: usize = 8;
/// Folders whose listings are kept: a source and a target, with some to spare.
const FOLDERS_KEPT: usize = 4;

#[derive(Debug)]
enum Names {
    NotListed,
    Listed(HashMap<EntryName, Entry>),
    /// The folder is gone.
    Missing,
}

#[derive(Debug)]
struct Folder {
    path: VfsPath,
    lookups: usize,
    names: Names,
}

/// Looks up many items at one moment, before a continued job changes anything: a few by themselves,
/// more of one folder through its listing.
#[derive(Debug, Default)]
pub(super) struct FoundItems {
    /// The one used last is last.
    folders: Vec<Folder>,
}

impl FoundItems {
    pub(super) fn entry(&mut self, state: &ExecutionState<'_>, path: &VfsPath) -> Found {
        let (Some(parent), Some(name)) = (path.parent(), path.name()) else {
            return look_up(state, path);
        };
        let mut folder = self.take(parent);
        folder.lookups += 1;
        if matches!(folder.names, Names::NotListed) && folder.lookups > LOOKUPS_BEFORE_LISTING {
            folder.names = match state.list(&folder.path) {
                Ok(entries) => Names::Listed(by_name(entries)),
                Err(error) if is_missing(&error) => Names::Missing,
                Err(_) => Names::NotListed,
            };
        }
        let found = match &folder.names {
            Names::Missing => Some(Found::Missing),
            // A listing need not tell where a link leads.
            Names::Listed(names) => names
                .get(name)
                .filter(|entry| entry.kind != EntryKind::Symlink)
                .map(|entry| Found::Item(entry.clone())),
            Names::NotListed => None,
        };
        self.folders.push(folder);
        // The disk may spell a name in another way than the listing.
        found.unwrap_or_else(|| look_up(state, path))
    }

    /// The folder out of those kept, which leaves room to put it back as the last.
    fn take(&mut self, path: VfsPath) -> Folder {
        if let Some(index) = self.folders.iter().position(|folder| folder.path == path) {
            return self.folders.remove(index);
        }
        if self.folders.len() >= FOLDERS_KEPT {
            self.folders.remove(0);
        }
        Folder {
            path,
            lookups: 0,
            names: Names::NotListed,
        }
    }
}

/// The entries of a folder; none when it is gone.
pub(super) fn entries_of(
    state: &ExecutionState<'_>,
    folder: &VfsPath,
) -> Result<Vec<Entry>, DomainError> {
    match state.list(folder) {
        Err(error) if is_missing(&error) => Ok(Vec::new()),
        listed => listed,
    }
}

fn look_up(state: &ExecutionState<'_>, path: &VfsPath) -> Found {
    match state.stat(path) {
        Ok(entry) => Found::Item(entry),
        Err(error) if is_missing(&error) => Found::Missing,
        Err(_) => Found::Unknown,
    }
}

fn by_name(entries: Vec<Entry>) -> HashMap<EntryName, Entry> {
    let named = entries
        .into_iter()
        .filter_map(|entry| Some((entry.path.name()?.clone(), entry)));
    named.collect()
}

fn is_missing(error: &DomainError) -> bool {
    matches!(
        error.code,
        DomainErrorCode::NotFound | DomainErrorCode::NotADirectory
    )
}
