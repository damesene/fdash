//! Counterpart of `packages/application/src/use-cases/upload-file.ts`.

use std::collections::HashSet;
use std::fmt;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_domain::{
    DomainError, DomainErrorCode, Entry, EntryKind, EntryName, NameRules, UserIdentity, VfsPath,
    is_upload_temp_file_name, name_problem, numbered_name, safe_name, upload_temp_file_name,
};
use fdash_json::{Json, from_integer};
use futures_util::{StreamExt as _, stream};

use super::UseCaseDeps;
use crate::list_all_entries;
use crate::ports::{
    AccessAction, ByteSource, CancelSignal, ListOptions, RenameOptions, VfsProvider, WriteOptions,
};

/// Numbered names tried for `Rename` before giving up.
const MAX_NUMBERED_NAMES: u64 = 10_000;

/// Times the final rename is tried again with the next free number when another file took the name.
const MAX_RENAME_RETRIES: usize = 20;

/// A leftover temporary upload file this old (by its modification time) is removed (C-7).
const STALE_UPLOAD_MS: i64 = 60 * 60 * 1000;

/// Folders checked for leftover temporary files are remembered up to this many, then forgotten.
const MAX_SWEPT_FOLDERS: usize = 10_000;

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
#[derive(Debug)]
pub struct UploadFile {
    deps: Arc<UseCaseDeps>,
    /// Temporary files of uploads in progress in this process.
    in_flight: Mutex<HashSet<EntryName>>,
    /// Folders already checked for leftover temporary files since this process started.
    swept: Mutex<HashSet<VfsPath>>,
}

impl UploadFile {
    pub(super) fn new(deps: &Arc<UseCaseDeps>) -> Self {
        Self {
            deps: Arc::clone(deps),
            in_flight: Mutex::default(),
            swept: Mutex::default(),
        }
    }

    pub async fn execute(
        &self,
        identity: &UserIdentity,
        request: UploadRequest,
    ) -> Result<Entry, DomainError> {
        let UploadRequest { dir, name, .. } = &request;
        let write = AccessAction::Write;
        let wanted = dir.child(name);
        self.deps.check_path(identity, write, &wanted).await?;
        let limit = self.deps.limits.max_upload_bytes;
        if request.expected_bytes.is_some_and(|bytes| bytes > limit) {
            return Err(too_large(limit, None));
        }
        let provider = self.deps.resolver.provider(dir).await?;
        // A name the root cannot store (G45) is refused before anything is written, as upload jobs do.
        if let Some(rules) = &provider.capabilities().name_rules {
            check_name(dir, name, rules)?;
        }
        check_folder(&provider, dir).await?;
        let target = free_target(&provider, &wanted, name, request.conflict).await?;
        if target != wanted {
            // A renamed upload needs write access under its new name too.
            self.deps.check_path(identity, write, &target).await?;
        }
        let temporary = EntryName::parse(&upload_temp_file_name(&self.deps.ids.next()))?;
        let dir = dir.clone();
        let partial = dir.child(&temporary);
        let in_flight = InFlight::new(&self.in_flight, temporary);
        let placed = self
            .write_and_place(identity, &provider, &partial, target, request)
            .await;
        let written = match placed {
            Ok(path) => provider.stat(&path).await,
            Err(error) => Err(error),
        };
        drop(in_flight);
        self.sweep_leftovers(&provider, &dir).await;
        written
    }

    /// Streams the bytes to `partial` and renames it into place; answers the final path.
    async fn write_and_place(
        &self,
        identity: &UserIdentity,
        provider: &Arc<dyn VfsProvider>,
        partial: &VfsPath,
        target: VfsPath,
        request: UploadRequest,
    ) -> Result<VfsPath, DomainError> {
        let limit = self.deps.limits.max_upload_bytes;
        let mut data = limited(request.data, limit, request.expected_bytes);
        let options = WriteOptions {
            signal: request.signal,
            ..WriteOptions::default()
        };
        provider.write(partial, &mut data, options).await?;
        let overwrite = request.conflict == UploadConflict::Overwrite;
        let mut current = target;
        let mut retries = 0;
        loop {
            let options = RenameOptions {
                overwrite,
                confine_to: None,
            };
            let Err(error) = provider.rename(partial, &current, options).await else {
                return Ok(current);
            };
            let is_taken = request.conflict == UploadConflict::Rename
                && error.code == DomainErrorCode::AlreadyExists;
            if !is_taken || retries == MAX_RENAME_RETRIES {
                return Err(error);
            }
            retries += 1;
            // Another file took the name during the upload: take the next free number.
            let wanted = request.dir.child(&request.name);
            current = free_target(provider, &wanted, &request.name, request.conflict).await?;
            let action = AccessAction::Write;
            self.deps.check_path(identity, action, &current).await?;
        }
    }

    /// Removes temporary files of uploads that ended without cleaning up (a crash or a kill), once per
    /// folder per process. Only files named exactly `.fdash-upload-<id>`, older than
    /// [`STALE_UPLOAD_MS`] and not written by an upload in progress are removed; failures are ignored,
    /// the upload itself is already done.
    async fn sweep_leftovers(&self, provider: &Arc<dyn VfsProvider>, dir: &VfsPath) {
        {
            let mut swept = lock(&self.swept);
            if swept.contains(dir) {
                return;
            }
            if swept.len() >= MAX_SWEPT_FOLDERS {
                swept.clear();
            }
            swept.insert(dir.clone());
        }
        let options = ListOptions {
            child_counts: false,
            ..ListOptions::default()
        };
        let Ok(entries) = list_all_entries(&**provider, dir, options).await else {
            return;
        };
        let now = self.deps.clock.now();
        for entry in entries {
            let is_leftover = entry.kind == EntryKind::File
                && now - entry.mtime_ms > STALE_UPLOAD_MS
                && entry.path.name().is_some_and(|name| {
                    name.as_str().is_some_and(is_upload_temp_file_name)
                        && !lock(&self.in_flight).contains(name)
                });
            if is_leftover {
                drop(provider.remove(&entry.path, false).await);
            }
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Keeps a temporary file from being taken for a leftover, until it is dropped.
struct InFlight<'a> {
    names: &'a Mutex<HashSet<EntryName>>,
    name: EntryName,
}

impl<'a> InFlight<'a> {
    fn new(names: &'a Mutex<HashSet<EntryName>>, name: EntryName) -> Self {
        lock(names).insert(name.clone());
        Self { names, name }
    }
}

impl Drop for InFlight<'_> {
    fn drop(&mut self) {
        lock(self.names).remove(&self.name);
    }
}

/// Where the upload goes: `wanted`, or with `Rename` the first free numbered name.
async fn free_target(
    provider: &Arc<dyn VfsProvider>,
    wanted: &VfsPath,
    name: &EntryName,
    conflict: UploadConflict,
) -> Result<VfsPath, DomainError> {
    let taken = |message: &str| {
        Err(DomainError::new(DomainErrorCode::AlreadyExists, message)
            .with_details([("path", wanted.to_string().into())]))
    };
    let Some(existing) = found(provider, wanted).await? else {
        return Ok(wanted.clone());
    };
    match conflict {
        UploadConflict::Overwrite if existing.kind == EntryKind::File => Ok(wanted.clone()),
        UploadConflict::Fail | UploadConflict::Overwrite => taken("An item with this name exists"),
        UploadConflict::Rename => {
            let dir = wanted.parent().unwrap_or_else(|| wanted.clone());
            for number in 2..MAX_NUMBERED_NAMES {
                let candidate = dir.child(&numbered_name(name, number));
                if found(provider, &candidate).await?.is_none() {
                    return Ok(candidate);
                }
            }
            taken("No free numbered name was found")
        }
    }
}

async fn found(
    provider: &Arc<dyn VfsProvider>,
    path: &VfsPath,
) -> Result<Option<Entry>, DomainError> {
    match provider.stat(path).await {
        Ok(entry) => Ok(Some(entry)),
        Err(error) if error.code == DomainErrorCode::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

/// Fails unless `dir` is a folder.
pub(super) async fn check_folder(
    provider: &Arc<dyn VfsProvider>,
    dir: &VfsPath,
) -> Result<(), DomainError> {
    if provider.stat(dir).await?.kind == EntryKind::Directory {
        return Ok(());
    }
    Err(
        DomainError::new(DomainErrorCode::NotADirectory, "Not a folder")
            .with_details([("path", dir.to_string().into())]),
    )
}

/// Refuses a name for an item in `dir` that the root cannot store, with one it can.
pub(super) fn check_name(
    dir: &VfsPath,
    name: &EntryName,
    rules: &NameRules,
) -> Result<(), DomainError> {
    let Some(problem) = name_problem(name, rules) else {
        return Ok(());
    };
    let message = "The target cannot store this name";
    Err(
        DomainError::new(DomainErrorCode::InvalidName, message).with_details([
            ("path", dir.child(name).to_string().into()),
            ("problem", problem.as_str().into()),
            ("suggestedName", safe_name(name, rules).to_string().into()),
        ]),
    )
}

/// The answer to a file larger than uploads allow; `index` is its place in an upload job.
pub(super) fn too_large(max_bytes: u64, index: Option<usize>) -> DomainError {
    let index = index.and_then(|index| u32::try_from(index).ok());
    let details = [
        ("reason", "tooLarge".into()),
        ("maxBytes", byte_count(max_bytes)),
    ];
    let index = index.map(|index| ("index", index.into()));
    let message = "The file is larger than uploads allow";
    DomainError::new(DomainErrorCode::ValidationError, message)
        .with_details(details.into_iter().chain(index))
}

/// The answer to bytes that are not as many as announced.
pub(super) fn size_mismatch(message: &str, expected_bytes: u64) -> DomainError {
    DomainError::new(DomainErrorCode::ValidationError, message).with_details([
        ("reason", "sizeMismatch".into()),
        ("expectedBytes", byte_count(expected_bytes)),
    ])
}

fn byte_count(bytes: u64) -> Json {
    Json::Number(from_integer(i64::try_from(bytes).unwrap_or(i64::MAX)))
}

/// Passes `source` on and stops it with an error as soon as it passes `max_bytes` or the announced
/// `expected_bytes`, or when it ends short of `expected_bytes`; the write fails then and its
/// temporary file is removed.
fn limited(source: ByteSource, max_bytes: u64, expected_bytes: Option<u64>) -> ByteSource {
    let mismatch = |expected| {
        size_mismatch(
            "The upload's bytes differ from its announced size",
            expected,
        )
    };
    let next = move |(mut source, total): (ByteSource, u64)| async move {
        let Some(chunk) = source.next().await else {
            let short = expected_bytes.filter(|expected| *expected != total);
            return short.map_or(Ok(None), |expected| Err(mismatch(expected)));
        };
        let chunk = chunk?;
        let total = total.saturating_add(u64::try_from(chunk.len()).unwrap_or(u64::MAX));
        if total > max_bytes {
            return Err(too_large(max_bytes, None));
        }
        match expected_bytes.filter(|expected| total > *expected) {
            Some(expected) => Err(mismatch(expected)),
            None => Ok(Some((chunk, (source, total)))),
        }
    };
    stream::try_unfold((source, 0), next).boxed()
}
