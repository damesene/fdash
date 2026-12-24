//! Counterpart of `packages/application/src/use-cases/upload-file.ts`.

use std::fmt;

use fdash_domain::{DomainError, Entry, EntryName, UserIdentity, VfsPath};

use super::not_ported::not_ported;
use crate::ports::{ByteSource, CancelSignal};

/// What an existing file of the name does to the upload.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UploadConflict {
    Fail,
    /// Replaces a file.
    Overwrite,
    /// Takes `name (2).ext`.
    Rename,
}

pub struct UploadRequest {
    pub dir: VfsPath,
    pub name: EntryName,
    pub data: ByteSource,
    pub conflict: UploadConflict,
    pub signal: Option<CancelSignal>,
    /// The exact size the client announced (an upload job's declared size, a `Content-Length`): more
    /// than the limit is refused before anything is written, and a stream that ends with a different
    /// number of bytes is refused (`VALIDATION_ERROR`, reason `sizeMismatch`).
    pub expected_bytes: Option<u64>,
}

impl fmt::Debug for UploadRequest {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("UploadRequest");
        fields.field("dir", &self.dir).field("name", &self.name);
        fields.field("conflict", &self.conflict);
        fields.field("expected_bytes", &self.expected_bytes);
        fields.finish_non_exhaustive()
    }
}

use_case! {
    /// Writes an uploaded file (brief 7.1: uploads are streamed by the server, not a job). The bytes go
    /// to a temporary `.fdash-upload-<id>` file in the folder, renamed to the final name only when
    /// complete, so a broken upload never leaves a half file under the real name. Larger than the
    /// configured limit is `VALIDATION_ERROR` with reason `tooLarge` and the limit as `maxBytes`:
    /// refused at once when the announced size is larger, else cut off when the stream passes it, its
    /// temporary file removed.
    ///
    /// With `Rename`, a name taken by another file while the bytes were streamed moves the upload to
    /// the next free number instead of losing it. Temporary files left by uploads cut off by a crash
    /// are removed from a folder the first time this process uploads into it, when older than an hour
    /// and not in use. One instance writes all uploads, because it knows the temporary files in use.
    UploadFile
}

impl UploadFile {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        request: UploadRequest,
    ) -> Result<Entry, DomainError> {
        not_ported("UploadFile", (&self.deps, identity, request)).await
    }
}
