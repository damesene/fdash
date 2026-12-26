//! Port: the files of one root.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{DirectoryListing, DomainError, Entry, RootCapabilities, VfsPath};
use futures_util::stream::BoxStream;

use super::{ByteSource, CancelSignal};

/// Inclusive start, exclusive end, in bytes. No `end` means "to the end of the file".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ByteRange {
    pub start: u64,
    pub end: Option<u64>,
}

/// Size, time and mode of a file as they were when the provider opened it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OpenedFile {
    pub size: u64,
    pub mtime_ms: i64,
    /// Absent where the root has no POSIX permissions.
    pub mode: Option<u32>,
}

/// The bytes of a file: a [`ByteSource`], or a reader for blocking code.
#[derive(Debug)]
pub struct OpenedContent<Data> {
    pub data: Data,
    /// The file the bytes come from, where the provider knows it. An `Entry` looked up before may be
    /// older: a copy takes what it keeps of a file (size, time, mode) from here.
    pub opened: Option<OpenedFile>,
}

/// Options of reading a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ReadOptions {
    /// Only these bytes. A range past the end fails when it is read there: the file shrank.
    pub range: Option<ByteRange>,
    /// The range may reach past the end and is then shorter: only a file that ends before the size it had
    /// when it was opened shrank, also without a range. One that grew is read to its new end. Never for a length that was announced to somebody (M1-01).
    pub at_most: bool,
    /// The caller reads all of it now, so a provider may already read a small file while it opens it
    /// instead of opening it again.
    pub now: bool,
}

impl ReadOptions {
    /// The bytes from `start` up to `end`.
    pub fn between(start: u64, end: u64) -> Self {
        let end = Some(end);
        Self {
            range: Some(ByteRange { start, end }),
            ..Self::default()
        }
    }
}

/// Options of listing a folder.
#[derive(Debug, Clone)]
pub struct ListOptions {
    pub signal: Option<CancelSignal>,
    /// Token from the previous page.
    pub cursor: Option<String>,
    /// Upper bound of entries per page; v1 providers may ignore it and return everything.
    pub limit: Option<usize>,
    /// False when the caller does not need `Entry::child_count`, which costs a look into every folder.
    pub child_counts: bool,
}

impl Default for ListOptions {
    fn default() -> Self {
        Self {
            signal: None,
            cursor: None,
            limit: None,
            child_counts: true,
        }
    }
}

/// The entries of a folder in parts, some of which may be empty. After a failure it has ended; dropping it ends the reading.
pub type EntryParts = BoxStream<'static, Result<Vec<Entry>, DomainError>>;

/// Options of writing a file.
///
/// `confine_to` (here and in [`RenameOptions`]) keeps a mutation inside a directory: no existing item
/// between it and the mutated path (and the path itself, for writes) may be a symlink. Checked when the
/// item is created and again at the final rename, without following links. Plugin operation outputs use
/// it, because the names they create come from untrusted archive content.
#[derive(Debug, Clone, Default)]
pub struct WriteOptions {
    /// Without it an existing target fails with `ALREADY_EXISTS`. A directory is never replaced.
    pub overwrite: bool,
    pub confine_to: Option<VfsPath>,
    pub signal: Option<CancelSignal>,
    /// Modification time to set on the written file (copies preserve it, brief 7.5).
    pub mtime_ms: Option<i64>,
    /// POSIX mode bits to set. Applied only when the root has `supports_posix_permissions`; silently
    /// ignored otherwise ("preserve mode where the provider supports it", brief 7.5).
    pub mode: Option<u32>,
}

/// Options of renaming an item; `confine_to` as in [`WriteOptions`].
#[derive(Debug, Clone, Default)]
pub struct RenameOptions {
    pub overwrite: bool,
    pub confine_to: Option<VfsPath>,
}

/// Access to the files of one root, for the server. [`BlockingVfs`](super::BlockingVfs) is the same for
/// the job worker.
///
/// Promises, of both:
/// - `root` is the root directory this provider serves (a configured root or a mount); every path
///   it accepts has the same `root_key`.
/// - A name the platform cannot store (`/` in a POSIX name, reserved names on Windows) fails with
///   `INVALID_NAME`; names are never joined into text without this check.
/// - Every path is resolved inside the root. A path that escapes it (for example through a symlink
///   swapped in on disk) fails with `OUTSIDE_ROOT`; this is re-checked on every call.
/// - Platform rules (reserved names, case-insensitive collisions, length limits) are enforced here and
///   reported as `INVALID_NAME`.
/// - Mutations on a root without the `writable` capability fail with `ROOT_READ_ONLY`.
/// - Typical errors: `NOT_FOUND`, `NOT_A_DIRECTORY`, `ALREADY_EXISTS`, `PERMISSION_DENIED`, `NO_SPACE`,
///   `IO_ERROR`, `CANCELLED`.
///
/// Mutation primitives are used by the job runtime and by uploads only; use cases never mutate
/// through them directly.
#[async_trait]
pub trait VfsProvider: fmt::Debug + Send + Sync {
    /// The root directory this provider serves (configured root or mount); see the promises.
    fn root(&self) -> &VfsPath;

    fn capabilities(&self) -> &RootCapabilities;

    /// Lists a directory, one page at a time (v1: all at once, no cursor). Order is unspecified. A
    /// cancelled signal yields `CANCELLED`; an unknown or stale cursor `VALIDATION_ERROR`.
    async fn list(
        &self,
        dir: &VfsPath,
        options: ListOptions,
    ) -> Result<DirectoryListing, DomainError>;

    /// The whole folder in parts, where the provider reads it that way: the next part is read when it is asked for, and all
    /// of them are what `list` answers, in the same order. `None`: the pages of `list` are the parts.
    fn list_in_parts(&self, _dir: &VfsPath, _options: ListOptions) -> Option<EntryParts> {
        None
    }

    /// Metadata of one item without following a final symlink. For a symlink, `Entry::symlink` carries
    /// the target when it resolves inside this root (the copy step uses it to recreate links).
    /// `Entry::identity` is filled when the provider can tell which item it is, `Entry::born` when it
    /// knows its creation time.
    async fn stat(&self, path: &VfsPath) -> Result<Entry, DomainError>;

    /// `Entry::identity` of the folder `dir` (links on the way followed) and then of every folder above
    /// it, as far as the provider can see, also above its root. A folder that would be copied or moved
    /// into one of them goes into itself, whatever paths name the two. Empty when it cannot tell.
    async fn folder_lineage(&self, dir: &VfsPath) -> Result<Vec<String>, DomainError>;

    /// Reads a file, optionally a byte range. A directory fails with `VALIDATION_ERROR`.
    async fn read(
        &self,
        path: &VfsPath,
        options: ReadOptions,
    ) -> Result<OpenedContent<ByteSource>, DomainError>;

    /// Free bytes on the disk that holds the folder `dir`, which may be another one than the root's, or
    /// `None` when the provider cannot tell.
    async fn free_space(&self, dir: &VfsPath) -> Result<Option<u64>, DomainError>;

    /// Creates one directory; the parent must exist. Existing target: `ALREADY_EXISTS`. `confine_to`
    /// as in [`WriteOptions`].
    async fn mkdir(&self, path: &VfsPath, confine_to: Option<&VfsPath>) -> Result<(), DomainError>;

    /// Writes a file from a stream. On failure no partially written target is left under `path`
    /// (callers that need an atomic replace write to a partial file and `rename` it, brief 7.5). An
    /// error the storage reports only when the file is closed fails the write too. `ALREADY_EXISTS` is
    /// answered before anything of `data` is read, so the same source can be written again.
    async fn write(
        &self,
        path: &VfsPath,
        data: &mut ByteSource,
        options: WriteOptions,
    ) -> Result<(), DomainError>;

    /// Creates a symlink at `path` pointing to `target`, which must be in this root (links to other
    /// roots or outside every root are skipped by the job runtime with a warning, brief 7.5). Fails with
    /// `UNSUPPORTED` when the root lacks `supports_symlinks`, `ALREADY_EXISTS` when `path` exists.
    async fn symlink(&self, path: &VfsPath, target: &VfsPath) -> Result<(), DomainError>;

    /// Renames or moves an item within this root. Without `overwrite` an existing target fails with
    /// `ALREADY_EXISTS`; moving a directory into itself fails with `CYCLE`. An item renamed onto its
    /// own entry stays as it is; onto another hard link of the same file, only the target name stays.
    /// Atomic on local storage. Moves between roots go through `RootRegistry::rename_across_roots`.
    async fn rename(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: RenameOptions,
    ) -> Result<(), DomainError>;

    /// Waits until the given items are on disk: the content of files, and the entries of all of them
    /// in their folders. A move that copies calls it before it removes a source. Does nothing where
    /// the storage has no such request.
    async fn sync(&self, paths: &[VfsPath]) -> Result<(), DomainError>;

    /// Removes a file, or a directory (recursively only with `recursive`). Permanent in v1.
    async fn remove(&self, path: &VfsPath, recursive: bool) -> Result<(), DomainError>;

    /// Releases connections or handles (an SFTP session, for example). Idempotent.
    async fn dispose(&self);
}
