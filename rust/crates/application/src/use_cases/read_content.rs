//! Reads a file or a part of it.

use std::fmt;
use std::sync::Arc;

use fdash_domain::{
    DomainError, DomainErrorCode, Entry, EntryKind, EntryName, UserIdentity, VfsPath,
};

use super::UseCaseDeps;
use crate::ports::{AccessAction, ByteSource, ReadOptions, VfsProvider};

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
        let ReadableFile {
            provider,
            entry,
            size,
        } = self.deps.readable_file(identity, path).await?;
        let name = path.name().ok_or_else(|| not_a_file(path))?;
        let wanted = range(size)?;
        // Always bounded by the size announced to the client: a file growing during the download must
        // not send more bytes than Content-Length says (M1-01).
        let ContentRange { start, end } = wanted.unwrap_or(ContentRange {
            start: 0,
            end: size,
        });
        let options = ReadOptions::between(start, end);
        let content = provider.read(&entry.path, options).await?;
        Ok(FileContent {
            entry,
            size,
            requested_name: name.clone(),
            data: content.data,
            range: wanted,
        })
    }
}

/// A file somebody may read.
pub(super) struct ReadableFile {
    pub(super) provider: Arc<dyn VfsProvider>,
    /// The file itself; for a symlink, the file it points to.
    pub(super) entry: Entry,
    pub(super) size: u64,
}

impl UseCaseDeps {
    /// The file at `path`, a link followed to a target inside its root.
    pub(super) async fn readable_file(
        &self,
        identity: &UserIdentity,
        path: &VfsPath,
    ) -> Result<ReadableFile, DomainError> {
        let provider = self.readable_provider(identity, path).await?;
        let mut entry = provider.stat(path).await?;
        if entry.kind == EntryKind::Symlink {
            let target = entry.symlink.and_then(|link| link.target).ok_or_else(|| {
                let message = "The link points outside its root";
                refused(DomainErrorCode::OutsideRoot, message, path)
            })?;
            // The target is read too, so the user must be allowed to read it (M1-11).
            self.check_path(identity, AccessAction::Read, &target)
                .await?;
            entry = provider.stat(&target).await?;
        }
        match (entry.kind, entry.size) {
            (EntryKind::File, Some(size)) => Ok(ReadableFile {
                provider,
                entry,
                size,
            }),
            _ => Err(not_a_file(path)),
        }
    }
}

fn not_a_file(path: &VfsPath) -> DomainError {
    refused(DomainErrorCode::ValidationError, "Not a file", path)
}

fn refused(code: DomainErrorCode, message: &str, path: &VfsPath) -> DomainError {
    DomainError::new(code, message).with_details([("path", path.to_string().into())])
}
