//! Counterpart of `packages/application/src/ports/upload-scheduler.ts`.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{
    DomainError, EntryName, Job, JobId, UploadConflictPolicy, UploadRun, UserId, VfsPath,
};

use super::CancelSource;

/// What `begin_file` answers: the file to write now, or that this index was received already.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UploadFileTicket {
    Write {
        /// The folder the file goes into and its name.
        dir: VfsPath,
        name: EntryName,
        conflict_policy: UploadConflictPolicy,
        /// The size the job announced for this file: exactly this many bytes must arrive.
        size: u64,
    },
    Received,
}

/// How the writing of one file ended.
#[derive(Debug, Clone, PartialEq)]
pub enum UploadFileOutcome {
    Written {
        bytes: u64,
    },
    Failed(DomainError),
    /// The browser's request ended before the file did (a closed tab, a lost connection).
    ClientGone,
}

/// The state of upload jobs (ADR-0029), owned by the `JobCoordinator` like every other job state
/// (ADR-0007): an upload takes no worker lane, its bytes are written by the use case that receives
/// them, and the coordinator says which file comes next, counts progress, cancels and ends it.
///
/// Errors: `NOT_FOUND` for an unknown upload or one of another user, `INVALID_TRANSITION` for an
/// upload that ended (cancelled, failed, done).
#[async_trait]
pub trait UploadScheduler: fmt::Debug + Send + Sync {
    /// Saves a new `Queued` upload job as `Running` and holds its files in memory; an upload without
    /// files (only folders) is done at once. When the id exists, the job is answered unchanged.
    async fn start_upload(&self, job: Job, run: UploadRun) -> Result<Job, DomainError>;

    /// Announces that file `index` of upload `id` arrives now. Files come one after another, in
    /// order: an earlier index is answered `Received` (a repeated request), a later one or a second
    /// file at once is `VALIDATION_ERROR`. `abort` is cancelled when the user cancels the upload while
    /// the file is written.
    async fn begin_file(
        &self,
        id: &JobId,
        owner_id: &UserId,
        index: usize,
        abort: CancelSource,
    ) -> Result<UploadFileTicket, DomainError>;

    /// Bytes of the file being written so far (published as progress, at most a few times a second).
    fn file_progress(&self, id: &JobId, index: usize, bytes: u64);

    /// Ends file `index`: a written file counts and the last one finishes the job; a failure fails
    /// it, unless the user cancelled it meanwhile, which makes it `Cancelled`. Answers the job.
    async fn end_file(
        &self,
        id: &JobId,
        index: usize,
        outcome: UploadFileOutcome,
    ) -> Result<Job, DomainError>;

    /// Fails the running uploads that waited for their next file since before `idle_before`
    /// (milliseconds since the epoch): the browser that sends them is gone. Answers how many.
    async fn expire_stalled_uploads(&self, idle_before: i64) -> Result<usize, DomainError>;
}
