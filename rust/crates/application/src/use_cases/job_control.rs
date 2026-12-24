//! Counterpart of `packages/application/src/use-cases/job-control.ts`.

use fdash_domain::{DomainError, DomainErrorCode, JobId, JobStatus, UserIdentity};

use crate::ports::{AccessAction, JobListFilter, JobOwner};
use crate::{JobAnswer, JobView};

/// The statuses "Clear finished" removes: jobs that ended well. Failed ones stay (they carry Retry).
const CLEARED_STATUSES: [JobStatus; 2] = [JobStatus::Succeeded, JobStatus::Cancelled];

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
        let deps = &self.deps;
        deps.own_job(identity, id, AccessAction::Control).await?;
        deps.scheduler.cancel(id).await?;
        deps.own_job(identity, id, AccessAction::Read).await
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
        let deps = &self.deps;
        deps.own_job(identity, id, AccessAction::Control).await?;
        deps.scheduler.answer(id, answer).await?;
        deps.own_job(identity, id, AccessAction::Read).await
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
        let deps = &self.deps;
        deps.own_job(identity, id, AccessAction::Control).await?;
        deps.scheduler.resume(id).await?;
        deps.own_job(identity, id, AccessAction::Read).await
    }
}

use_case! {
    /// Removes a finished, interrupted or draft job from the list; the scheduler publishes
    /// `job.removed`. A queued or active job must be cancelled by the user first.
    DiscardJob
}

impl DiscardJob {
    pub async fn execute(&self, identity: &UserIdentity, id: &JobId) -> Result<(), DomainError> {
        let action = AccessAction::Control;
        self.deps.own_job(identity, id, action).await?;
        self.deps.scheduler.discard(id).await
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
        let finished = JobListFilter {
            owner: JobOwner::User(identity.id.clone()),
            statuses: Some(CLEARED_STATUSES.into()),
            limit: None,
        };
        let mut removed = 0;
        for job in self.deps.jobs.list(finished).await? {
            let allowed = self.deps.check_job(identity, AccessAction::Control, &job);
            if allowed.await.is_err() {
                continue;
            }
            match self.deps.scheduler.discard(&job.id).await {
                Ok(()) => removed += 1,
                Err(error) if error.code == DomainErrorCode::NotFound => {}
                Err(error) => return Err(error),
            }
        }
        Ok(removed)
    }
}
