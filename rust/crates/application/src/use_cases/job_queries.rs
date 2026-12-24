//! Counterpart of `packages/application/src/use-cases/job-queries.ts`.

use fdash_domain::{DomainError, DomainErrorCode, Job, JobId, JobStatus, UserIdentity};

use super::UseCaseDeps;
use crate::JobView;
use crate::ports::{AccessAction, AccessResource, JobListFilter, JobOwner};

/// At most this many finished jobs per list (newest first); older ones are pruned by retention.
/// Unfinished jobs (queued, active, interrupted, drafts) are always listed, so an old interrupted
/// job can still be resumed or removed.
const FINISHED_LIST_LIMIT: usize = 500;

impl UseCaseDeps {
    /// A job of the user with the access policy's consent; someone else's job looks missing. The view
    /// carries the scheduler's live state while the job runs.
    pub(crate) async fn own_job(
        &self,
        identity: &UserIdentity,
        id: &JobId,
        action: AccessAction,
    ) -> Result<JobView, DomainError> {
        let stored = self.jobs.get(id).await?;
        if stored.owner_id != identity.id {
            let missing = DomainError::new(DomainErrorCode::NotFound, "Job not found");
            return Err(missing.with_details([("jobId", id.as_str().into())]));
        }
        self.check_job(identity, action, &stored).await?;
        Ok(self.view_of(stored))
    }

    /// Asks the access policy for `action` on `job`.
    pub(super) async fn check_job(
        &self,
        identity: &UserIdentity,
        action: AccessAction,
        job: &Job,
    ) -> Result<(), DomainError> {
        let resource = AccessResource::Job {
            job_id: job.id.clone(),
            owner_id: job.owner_id.clone(),
        };
        self.access.check(identity, action, resource).await
    }

    fn view_of(&self, stored: Job) -> JobView {
        let live = self.scheduler.live(&stored.id);
        live.unwrap_or_else(|| stored.into())
    }
}

use_case! {
    /// The user's jobs, newest first, optionally of some statuses (the jobs drawer).
    ListJobs
}

impl ListJobs {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        statuses: Option<&[JobStatus]>,
    ) -> Result<Vec<JobView>, DomainError> {
        let wanted = statuses.unwrap_or(JobStatus::ALL).iter().copied();
        let (finished, unfinished) = wanted.partition(|status| status.is_terminal());
        let list = |statuses: Vec<JobStatus>, limit| {
            let owner = JobOwner::User(identity.id.clone());
            let statuses = Some(statuses);
            self.deps.jobs.list(JobListFilter {
                owner,
                statuses,
                limit,
            })
        };
        let mut listed = list(unfinished, None).await?;
        listed.extend(list(finished, Some(FINISHED_LIST_LIMIT)).await?);
        listed.sort_by(|a, b| {
            let newest = b.created_at.cmp(&a.created_at);
            newest.then_with(|| b.id.as_str().cmp(a.id.as_str()))
        });
        let mut visible = Vec::with_capacity(listed.len());
        for job in listed {
            let allowed = self.deps.check_job(identity, AccessAction::Read, &job);
            if allowed.await.is_ok() {
                visible.push(self.deps.view_of(job));
            }
        }
        Ok(visible)
    }
}

use_case! {
    /// A job of the user with the access policy's consent; someone else's job looks missing. The view
    /// carries the scheduler's live state while the job runs.
    GetJob
}

impl GetJob {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
    ) -> Result<JobView, DomainError> {
        self.deps.own_job(identity, id, AccessAction::Read).await
    }
}
