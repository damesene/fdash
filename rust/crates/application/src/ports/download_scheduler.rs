//! Counterpart of `packages/application/src/ports/download-scheduler.ts`.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{DomainError, DownloadRun, EntryName, Job, JobId, UserId};

use super::ByteSource;

/// The file of a claimed download, as the HTTP response sends it.
pub struct DownloadFile {
    pub file_name: EntryName,
    pub mime: String,
    /// The bytes the job's plugin writes, as they come from its worker. It waits while the job is
    /// queued; it fails when the job fails or is cancelled before the file is complete, so the
    /// response ends without its last chunk. Dropping it before the end (the browser went away, also
    /// while it waits) cancels the job.
    pub bytes: ByteSource,
}

impl fmt::Debug for DownloadFile {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("DownloadFile");
        fields.field("file_name", &self.file_name);
        fields.field("mime", &self.mime).finish_non_exhaustive()
    }
}

/// The state of download jobs (ADR-0033), owned by the `JobCoordinator` like every other job state
/// (ADR-0007): a download waits, unclaimed and without a worker, until its browser fetches it; then
/// it is queued and runs in a worker like a plan job, and its file arrives on a binary stream of
/// the worker's link.
///
/// Errors: `NOT_FOUND` for an unknown download or one of another user, `INVALID_TRANSITION` for one
/// that was claimed already or has ended.
#[async_trait]
pub trait DownloadScheduler: fmt::Debug + Send + Sync {
    /// Saves a new `Queued` download job and keeps its run in memory, unclaimed (no worker starts).
    /// When the id exists, the job is answered unchanged.
    async fn create_download(&self, job: Job, run: DownloadRun) -> Result<Job, DomainError>;

    /// Claims download `id` of `owner_id` for the browser's request, once: the job queues to run.
    async fn claim_download(
        &self,
        id: &JobId,
        owner_id: &UserId,
    ) -> Result<DownloadFile, DomainError>;

    /// Fails the downloads still unclaimed that were created before `created_before` (milliseconds
    /// since the epoch): their browser never fetched them. Answers how many.
    async fn expire_unclaimed_downloads(&self, created_before: i64) -> Result<usize, DomainError>;

    /// A download job with what it runs (one plugin operation) as its plan, for finding the plugins
    /// and mounts it uses; the job unchanged when its run is not held here. Never saved.
    fn planned(&self, job: Job) -> Job;
}
