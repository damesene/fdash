//! Counterpart of `packages/application/src/ports/job-repository.ts`.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{
    DomainError, IntendedStep, Job, JobId, JobStatus, JobStep, RecordedStep, StepRef, UserId,
    VfsPath,
};
use fdash_json::WireText;

use super::LogLevel;
use crate::plugins::ReportTable;

/// Whose jobs. Always named, so a use case cannot forget to filter by identity.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JobOwner {
    User(UserId),
    /// For the coordinator and maintenance only.
    All,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JobListFilter {
    pub owner: JobOwner,
    /// Only jobs in one of these; `None` for any.
    pub statuses: Option<Vec<JobStatus>>,
    /// Newest first; at most this many.
    pub limit: Option<usize>,
}

/// Where a page of recorded steps starts and how long it is (keyset paging, F-07).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecordedStepPageRequest {
    /// Only the steps of whole operations (`StepRef::is_whole_operation`), not those of the items in
    /// them.
    pub whole_operations: bool,
    /// The last ref of the previous page; absent for the first page.
    pub after: Option<StepRef>,
    /// Most steps in the page (at least 1).
    pub limit: usize,
}

/// One page of recorded steps in the store's order (ascending ref).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct RecordedStepPage {
    pub steps: Vec<RecordedStep>,
    /// Another page follows; ask for it with `after` set to the last ref of this one.
    pub more: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JobLogEntry {
    /// Milliseconds since the Unix epoch.
    pub ts: i64,
    pub level: LogLevel,
    pub message: WireText,
}

/// Temporary files of a job that has ended which could not be removed yet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LeftFiles {
    pub job_id: JobId,
    pub files: Vec<VfsPath>,
}

/// Durable storage of jobs, their completed steps and logs. Only the server process holds an
/// implementation (single writer).
///
/// Promises: `save` is atomic per job; `save_steps` is atomic per batch and idempotent per job and
/// ref; all methods are safe to call concurrently. Failures of the store itself are reported as
/// `IO_ERROR`.
#[async_trait]
pub trait JobRepository: fmt::Debug + Send + Sync {
    /// Inserts or replaces the job record.
    async fn save(&self, job: &Job) -> Result<(), DomainError>;

    /// The job, or `NOT_FOUND`. Ownership is checked by the caller.
    async fn get(&self, id: &JobId) -> Result<Job, DomainError>;

    async fn list(&self, filter: JobListFilter) -> Result<Vec<Job>, DomainError>;

    /// Records ended steps of a job in one batch; each replaces what was recorded of its ref.
    async fn save_steps(&self, job_id: &JobId, steps: &[JobStep]) -> Result<(), DomainError>;

    /// Records steps about to begin, atomic per batch. Durable when it returns: the job changes
    /// nothing before that.
    async fn save_intents(&self, job_id: &JobId, steps: &[IntendedStep])
    -> Result<(), DomainError>;

    /// One page of the steps already done or skipped, and of those begun without a recorded end or
    /// failed after their intent was saved (both `Started`), used to resume or retry a job (F-07):
    /// ascending by ref, the refs after `page.after`, at most `page.limit`. A job of millions of steps
    /// is read page by page, never as one list. Keyset paging: steps saved between two calls appear in
    /// a later page only when they sort after `after`.
    async fn recorded_steps(
        &self,
        job_id: &JobId,
        page: RecordedStepPageRequest,
    ) -> Result<RecordedStepPage, DomainError>;

    /// Records every step `recorded_steps` answers for `from` as one of `to` too (a retry goes on after
    /// them). In parts, so a job of millions of steps holds nobody up: until it returns, or after an
    /// error, `to` may have some of them only and must not run.
    async fn copy_recorded_steps(&self, from: &JobId, to: &JobId) -> Result<(), DomainError>;

    /// Appends log lines; the store caps the number kept per job.
    async fn append_logs(&self, job_id: &JobId, entries: &[JobLogEntry])
    -> Result<(), DomainError>;

    /// Stores the report a plugin task produced, once, before the job is saved as finished. It is
    /// removed with the job.
    async fn save_report(&self, job_id: &JobId, report: &ReportTable) -> Result<(), DomainError>;

    /// The report of a job; `NOT_FOUND` when it has none.
    async fn report(&self, job_id: &JobId) -> Result<ReportTable, DomainError>;

    /// Remembers temporary files of a job that has ended, for the next start. They are kept when the
    /// job is deleted, until `forget_left_files`.
    async fn save_left_files(&self, left: &LeftFiles) -> Result<(), DomainError>;

    async fn left_files(&self) -> Result<Vec<LeftFiles>, DomainError>;

    async fn forget_left_files(&self, job_ids: &[JobId]) -> Result<(), DomainError>;

    /// Marks stored jobs whose folders are about to be searched for temporary files. The mark goes with
    /// the job, or with `clear_unsearched` once the search has ended.
    async fn mark_unsearched(&self, job_ids: &[JobId]) -> Result<(), DomainError>;

    /// The marked jobs, in no particular order.
    async fn unsearched_jobs(&self) -> Result<Vec<JobId>, DomainError>;

    async fn clear_unsearched(&self, job_ids: &[JobId]) -> Result<(), DomainError>;

    /// Removes a job with its steps and logs. Missing job: `NOT_FOUND`.
    async fn delete(&self, id: &JobId) -> Result<(), DomainError>;

    /// Deletes finished jobs that finished before `finished_before` (milliseconds since the epoch).
    /// Returns how many jobs were removed. Drafts are not touched: they expire through
    /// `JobScheduler::expire_drafts`, which announces each removal.
    async fn prune(&self, finished_before: i64) -> Result<usize, DomainError>;
}
