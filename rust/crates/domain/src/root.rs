//! A root (a top-level location) and what its file system can do.

use fdash_json::WireText;

use crate::name_rules::NameRules;
use crate::vfs_path::VfsPath;

/// What a root supports. Rules that depend on the platform are expressed as capabilities.
#[derive(Debug, Clone, PartialEq, Eq)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "each is a capability of its own"
)]
pub struct RootCapabilities {
    pub writable: bool,
    pub case_sensitive: bool,
    pub supports_symlinks: bool,
    pub supports_posix_permissions: bool,
    /// Which names the root can store (G45); absent when it stores every valid entry name (a mount,
    /// an in-memory root). A job checks the names it would write against them in its scan phase.
    pub name_rules: Option<NameRules>,
}

/// A top-level location: a configured root (typically a mounted volume) or a temporary mount, a file
/// opened as a folder by a plugin VFS provider (`path.mount()` set). `path` is the root directory; its
/// `root_key` identifies the root, its `root_id` names the configured root holding the data. A mount
/// is read-only in v1 and labelled with its source file's name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Root {
    pub path: VfsPath,
    pub label: WireText,
    /// What its owner named the volume of a drive; it describes the root and is never part of its label.
    pub volume_name: Option<WireText>,
    pub capabilities: RootCapabilities,
}
