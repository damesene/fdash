//! One item of a folder, as every provider describes it, and a page of a listing.

use crate::vfs_path::VfsPath;

text_enum! {
    EntryKind {
        File = "file",
        Directory = "directory",
        Symlink = "symlink",
        Other = "other",
    }
}

/// A file, directory, symlink or other item in a listing. Its name is the last segment of its path; in
/// TypeScript the root directory has an empty one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub path: VfsPath,
    pub kind: EntryKind,
    /// Size in bytes; absent for directories and when unknown.
    pub size: Option<u64>,
    /// Modification time in whole milliseconds since the Unix epoch; negative before 1970.
    pub mtime_ms: i64,
    /// POSIX mode bits, only when the root supports POSIX permissions.
    pub mode: Option<u32>,
    pub is_hidden: bool,
    /// Present for symlinks.
    pub symlink: Option<Symlink>,
    /// Number of direct children of a directory, hidden ones included. Present only for directories
    /// whose provider counted them; absent when not computed (too many folders, time budget spent,
    /// no permission, a symlink, or a provider that does not count).
    pub child_count: Option<u64>,
    /// Which item this is on the machine that holds it (device and file number): equal for two paths
    /// that lead to one item, also through different roots. Only `VfsProvider::stat` fills it, absent
    /// when the provider cannot tell. Hard links of one file share it, so equal identities of files
    /// still need `RootRegistry::same_entry`. Never sent to a client.
    pub identity: Option<String>,
    /// When the item was created, in nanoseconds since 1970 as decimal text: a rename or an edit keeps
    /// it, and it tells an item from a later one that got the file number of a deleted one, unless the
    /// creation time can repeat (`StepIntent::proof`). Only `VfsProvider::stat` fills it. Never sent to a
    /// client.
    pub born: Option<String>,
    /// `born` may be the time of the last change instead: they are equal, as for every item written at
    /// once, and a filesystem that keeps no creation time reports that one in its place.
    pub born_uncertain: bool,
    /// How many names (hard links) a file has. Only `VfsProvider::stat` fills it, where the filesystem
    /// tells it. Never sent to a client with an entry.
    pub links: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Symlink {
    /// Set only when the link resolves inside the same root; a link pointing outside every root or a
    /// broken link has no target.
    pub target: Option<VfsPath>,
}

/// One page of a directory listing (brief 9, envelope `{ entries, complete, cursor? }`). v1 providers
/// return everything at once; clients already handle further pages, so paged listings of huge
/// directories need no contract change. Every name is representable, so no item is ever dropped.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct DirectoryListing {
    pub entries: Vec<Entry>,
    /// Opaque token for the next page; `None` when the listing is complete.
    pub cursor: Option<String>,
}
