//! Counterpart of `packages/application/src/ports/job-scheduler.ts`.

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, IntendedStep, Job, JobId, Plan};

use crate::{JobAnswer, JobView};

/// Makes a changed draft of the one stored now.
pub type DraftChange<'a> = &'a mut (dyn FnMut(&Job) -> Result<Job, DomainError> + Send);

/// Accepts jobs for execution and controls them. Implemented by `JobCoordinator` in the application
/// layer (ADR-0007), which owns every status change of a job after its creation: use cases check
/// ownership and access, then ask this port; they never save a job's status themselves.
///
/// Errors: `NOT_FOUND` for an unknown job, `INVALID_TRANSITION` when the job is in a status that
/// does not allow the request (for example cancelling a finished job).
#[async_trait]
pub trait JobScheduler: fmt::Debug + Send + Sync {
    /// Saves a new `Queued` job and runs it when a slot is free. When a job with this id exists, it is
    /// returned unchanged and nothing is saved (idempotent submission by plan id, G38). Answers the
    /// job as it is after scheduling (it may already run).
    async fn submit(&self, job: Job) -> Result<Job, DomainError>;

    /// Saves a new draft (a clipboard draft, brief 11.5, or a plan template, ADR-0027) and announces it.
    /// `INVALID_TRANSITION` for any other status, `CONFLICT` when the id is taken.
    async fn create_draft(&self, job: Job) -> Result<Job, DomainError>;

    /// Changes a stored clipboard draft (adds sources). `change` gets the draft as it is now, after
    /// every earlier request, so two additions at once never lose items; what it returns must still be a
    /// draft. `INVALID_TRANSITION` when the job is no longer a draft (already pasted or started).
    async fn update_draft(&self, id: &JobId, change: DraftChange<'_>) -> Result<Job, DomainError>;

    /// Starts a draft, which its first start uses up (a clipboard draft's paste, any Start): the
    /// draft itself becomes the queued job that executes `plan` (domain `consume_draft`) and runs like
    /// a submitted job. `based_on` is the draft the plan was built and checked from; when it changed
    /// meanwhile the result is `CONFLICT` and nothing happens. `INVALID_TRANSITION` when the job is
    /// no longer a draft (started already).
    async fn consume_draft(&self, based_on: &Job, plan: Arc<Plan>) -> Result<Job, DomainError>;

    /// Queues an interrupted job again with the next attempt (brief 7.4). `INVALID_TRANSITION` for any
    /// other status and for a job marked `not_resumable`. Answers the job as it is after scheduling.
    async fn resume(&self, id: &JobId) -> Result<Job, DomainError>;

    /// Retries a failed job by a new one (owner decision 2026-12-21): marks the failed job with
    /// `retried_as` (domain `mark_retried`, published), then saves and queues `retry`, a new `Queued`
    /// job, like `submit`. `carried` are the steps the failed job began (domain `carried_steps`), stored
    /// as the retry's own before its worker starts, so it judges them like a resumed job.
    /// `INVALID_TRANSITION` when the job is not failed, `CONFLICT` when it was retried already; nothing
    /// changes then.
    async fn retry(
        &self,
        failed_id: &JobId,
        retry: Job,
        carried: &[IntendedStep],
    ) -> Result<Job, DomainError>;

    /// Removes a finished, interrupted or draft job with its steps and logs, and announces it. A queued
    /// or active job must be cancelled first (`INVALID_TRANSITION`).
    async fn discard(&self, id: &JobId) -> Result<(), DomainError>;

    /// Removes every draft created before `created_before` (milliseconds since the epoch; drafts
    /// expire, `jobs.draftExpiryHours`) and announces each, like `discard`. Runs in order with the other
    /// requests, so an `update_draft` or `consume_draft` that arrives later finds the draft gone
    /// (`NOT_FOUND`) and never saves it again. Returns how many were removed.
    async fn expire_drafts(&self, created_before: i64) -> Result<usize, DomainError>;

    /// Requests cancellation. Returns when the request is recorded, not when the job stops.
    async fn cancel(&self, id: &JobId) -> Result<(), DomainError>;

    /// Delivers the answer to the job's pending question.
    async fn answer(&self, id: &JobId, answer: JobAnswer) -> Result<(), DomainError>;

    /// What only the scheduler knows about an active job: its live state (progress is kept in memory
    /// between saves) and the question it waits on, or a newer state of a job whose last save failed.
    /// `None` when the stored job is current. Never waits for a request that runs.
    fn live(&self, id: &JobId) -> Option<JobView>;
}
