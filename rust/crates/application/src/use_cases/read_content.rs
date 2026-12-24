//! Counterpart of `packages/application/src/use-cases/read-content.ts`.

use std::fmt;

use fdash_domain::{DomainError, Entry, EntryName, UserIdentity, VfsPath};

use super::not_ported::not_ported;
use crate::ports::ByteSource;

/// Inclusive start, exclusive end; both inside the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ContentRange {
    pub start: u64,
    pub end: u64,
}

/// Which part of a file of the given size is wanted; `None` is the whole file. An error ends the
/// request before the file is opened, so the transport can answer 416.
pub type ChooseRange<'a> =
    &'a (dyn Fn(u64) -> Result<Option<ContentRange>, DomainError> + Send + Sync);

pub struct FileContent {
    /// The file itself; for a symlink, the file it points to (inside the same root).
    pub entry: Entry,
    /// The size of the file, also in `entry`.
    pub size: u64,
    /// The name the user asked for: the link's own name when the path is a symlink.
    pub requested_name: EntryName,
    /// The bytes of `range`, or of the whole file.
    pub data: ByteSource,
    pub range: Option<ContentRange>,
}

impl fmt::Debug for FileContent {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("FileContent");
        fields.field("entry", &self.entry).field("size", &self.size);
        fields.field("range", &self.range).finish_non_exhaustive()
    }
}

use_case! {
    /// Content of a file for download or a viewer, whole or one byte range. The range is checked
    /// against the size first, so the transport can answer 416 without opening the file. A symlink is
    /// followed only to a target inside its root.
    ReadContent
}

impl ReadContent {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        path: &VfsPath,
        range: ChooseRange<'_>,
    ) -> Result<FileContent, DomainError> {
        not_ported("ReadContent", (&self.deps, identity, path, range)).await
    }
}
