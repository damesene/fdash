//! The folders a job made or removed besides its steps, recorded so that the job can be taken back (ADR-0055).

use crate::step_intent::ItemMark;
use crate::vfs_path::VfsPath;

/// What a job did to a folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FolderChange {
    /// It was not there before; this is what it was right after.
    Made(ItemMark),
    /// A move emptied it and removed it.
    Removed,
}

/// A folder that operation `operation_index` of a job made or removed. A folder that existed, or that a plugin
/// made, has none. One can be missing (the worker was killed before it told), never be wrong.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JobFolder {
    pub operation_index: usize,
    pub path: VfsPath,
    pub change: FolderChange,
}
