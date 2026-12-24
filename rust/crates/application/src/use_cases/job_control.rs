//! Counterpart of `packages/application/src/use-cases/job-control.ts`.

use fdash_domain::{DomainError, JobId, UserIdentity};

use super::not_ported::not_ported;
use crate::{JobAnswer, JobView};

use_case! {
    /// Asks a job to stop: a queued job is cancelled at once, a running one through its worker.
    CancelJob
}

impl CancelJob {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
    ) -> Result<JobView, DomainError> {
        not_ported("CancelJob", (&self.deps, identity, id)).await
    }
}

use_case! {
    /// Answers the question a job waits on (a conflict).
    AnswerJob
}

impl AnswerJob {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
        answer: JobAnswer,
    ) -> Result<JobView, DomainError> {
        not_ported("AnswerJob", (&self.deps, identity, id, answer)).await
    }
}

use_case! {
    /// Runs an interrupted job again (brief 7.4): the scheduler queues it with the next attempt
    /// number, and its worker skips the steps completed before. A job marked not resumable is refused
    /// by the domain.
    ResumeJob
}

impl ResumeJob {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
    ) -> Result<JobView, DomainError> {
        not_ported("ResumeJob", (&self.deps, identity, id)).await
    }
}

use_case! {
    /// Removes a finished, interrupted or draft job from the list; the scheduler publishes
    /// `job.removed`. A queued or active job must be cancelled by the user first.
    DiscardJob
}

impl DiscardJob {
    pub async fn execute(&self, identity: &UserIdentity, id: &JobId) -> Result<(), DomainError> {
        not_ported("DiscardJob", (&self.deps, identity, id)).await
    }
}

use_case! {
    /// "Clear finished" in the jobs list (owner decision 2026-12-21): removes the user's done and
    /// cancelled jobs from the history, each like `DiscardJob` (with `job.removed`). Failed,
    /// interrupted, waiting, queued and running jobs stay. A job the access policy refuses is left
    /// alone, and one removed meanwhile (another browser) is skipped, so a repeat removes nothing
    /// more. Answers how many it removed.
    ClearFinishedJobs
}

impl ClearFinishedJobs {
    pub async fn execute(&self, identity: &UserIdentity) -> Result<usize, DomainError> {
        not_ported("ClearFinishedJobs", (&self.deps, identity)).await
    }
}
