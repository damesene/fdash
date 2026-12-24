//! Counterpart of `packages/job-runtime/src/executor/into-itself.ts`.

use std::collections::HashSet;

use fdash_domain::{DomainError, DomainErrorCode, Entry, EntryKind, VfsPath};

use super::execution_state::ExecutionState;
use super::file_copy::cycle;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum TransferMode {
    Copy,
    Move,
}

/// Identities (`Entry::identity`) of the folders one operation writes into: its target's parent and
/// every existing folder it merges into. A source folder that is one of them would take in its own
/// copy without end.
pub(super) type TargetFolders = HashSet<String>;

/// Refuses a folder that would be copied or moved into itself, also when links or overlapping roots
/// hide it behind another path (`CYCLE`), and answers the folders the operation writes into. A
/// target parent that does not exist yet (an earlier operation creates it) is checked when the
/// operation runs.
pub(super) fn target_folders_of(
    state: &ExecutionState<'_>,
    mode: TransferMode,
    source: &Entry,
    to: &VfsPath,
) -> Result<TargetFolders, DomainError> {
    let parent = match to.parent() {
        Some(parent) if source.kind == EntryKind::Directory => parent,
        _ => return Ok(TargetFolders::new()),
    };
    let lineage = match state.provider(to)?.folder_lineage(&parent) {
        Err(error) if error.code == DomainErrorCode::NotFound => return Ok(TargetFolders::new()),
        lineage => lineage?,
    };
    if is_one_of(source, &lineage) {
        return Err(into_itself(mode, &source.path, to));
    }
    Ok(lineage.into_iter().take(1).collect())
}

/// Whether the item is one of `folders`, as far as it can tell.
pub(super) fn is_one_of<'f>(entry: &Entry, folders: impl IntoIterator<Item = &'f String>) -> bool {
    let identity = entry.identity.as_ref();
    identity.is_some_and(|identity| folders.into_iter().any(|folder| folder == identity))
}

/// The error of a folder that was found among the folders it is copied or moved into.
pub(super) fn into_itself(mode: TransferMode, source: &VfsPath, to: &VfsPath) -> DomainError {
    let message = match mode {
        TransferMode::Copy => "A folder cannot be copied into itself",
        TransferMode::Move => "A folder cannot be moved into itself",
    };
    cycle(message, source, to)
}
