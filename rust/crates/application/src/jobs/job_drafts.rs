//! Counterpart of `packages/application/src/jobs/job-drafts.ts`: jobs that are not started yet or
//! start again, that is clipboard drafts as jobs (created, changed, pasted: a draft becomes the queued
//! job of its first paste or Start, and expired) and the retry of a failed job (a new queued job).

use std::sync::Arc;

use fdash_domain::{
    DomainError, DomainErrorCode, Job, JobDraft, JobId, JobStatus, Plan, RootId, consume_draft,
    mark_retried,
};

use super::coordination::Coordination;
use super::job_rules::{job_error, refused, refused_in_status};
use super::prepared_retries::as_prepared;
use crate::ports::DraftChange;

impl Coordination {
    pub(super) async fn create_draft(&self, job: Job) -> Result<Job, DomainError> {
        if !is_draft(&job) {
            let message = format!("Only a draft can be created, not '{}'", job.status);
            return Err(refused(message, &job.id));
        }
        self.check_new(&job.id).await?;
        self.save(&job).await?;
        Ok(job)
    }

    /// The draft `id` with `change` applied, not saved yet.
    pub(super) async fn changed_draft(
        &self,
        id: &JobId,
        change: DraftChange<'_>,
    ) -> Result<Job, DomainError> {
        let changed = change(&self.draft(id).await?)?;
        if changed.id != *id || !is_draft(&changed) {
            return Err(refused("A draft change must keep a draft", id));
        }
        Ok(changed)
    }

    pub(super) async fn consume_draft(
        self: &Arc<Self>,
        based_on: &Job,
        plan: Arc<Plan>,
        disks: Vec<(RootId, u64)>,
    ) -> Result<Job, DomainError> {
        let draft = self.draft(&based_on.id).await?;
        if !has_same_sources(&draft, based_on) {
            let message = "The clipboard changed meanwhile; paste again";
            let code = DomainErrorCode::Conflict;
            return Err(job_error(code, message, &based_on.id, []));
        }
        let mut queued = consume_draft(&draft, plan, self.deps.clock.now())?;
        queued.disks = disks;
        self.save(&queued).await?;
        Ok(self.enqueue(queued).await)
    }

    /// A failed job's retry (`JobScheduler::retry`): gives the new job the steps the failed one recorded,
    /// marks the failed job `retried_as`, then queues the new one. When one of these fails, the new job
    /// is removed and the failed one stays unmarked.
    pub(super) async fn retry(
        self: &Arc<Self>,
        failed_id: &JobId,
        retry: Job,
    ) -> Result<Job, DomainError> {
        let failed = self.latest(failed_id).await?;
        let marked = mark_retried(&failed, retry.id.clone())?;
        if retry.status != JobStatus::Queued || self.state().current(&retry.id).is_some() {
            return Err(refused("A retry must be a new queued job", &retry.id));
        }
        self.check_new(&retry.id).await?;
        // Not a job that can run before it has every step: a server stopped here must not start it.
        self.deps.jobs.save(&as_prepared(retry.clone())).await?;
        if let Err(error) = self.give_steps(&marked, &retry.id).await {
            drop(self.deps.jobs.delete(&retry.id).await);
            return Err(error);
        }
        if let Err(error) = self.save(&retry).await {
            drop(self.deps.jobs.delete(&retry.id).await);
            // Saving logs its own failure; the first one is the answer.
            drop(self.save(&failed).await);
            return Err(error);
        }
        Ok(self.enqueue(retry).await)
    }

    /// The mark comes last: it tells a later start that the retry has every step.
    async fn give_steps(&self, marked: &Job, retry_id: &JobId) -> Result<(), DomainError> {
        let copied = self.deps.jobs.copy_recorded_steps(&marked.id, retry_id);
        copied.await?;
        self.save(marked).await
    }

    pub(super) async fn expire_drafts(&self, created_before: i64) -> Result<usize, DomainError> {
        let mut drafts = self.stored(&[JobStatus::Draft]).await?;
        drafts.retain(|draft| draft.created_at < created_before);
        let mut removed = 0;
        for draft in drafts {
            match self.deps.jobs.delete(&draft.id).await {
                Ok(()) => {
                    removed += 1;
                    self.publish_removed(&draft);
                }
                // Gone already is fine; anything else is reported and tried again on the next run.
                Err(error) if error.code == DomainErrorCode::NotFound => {}
                Err(error) => return Err(error),
            }
        }
        Ok(removed)
    }

    /// `CONFLICT` when a job has this id.
    async fn check_new(&self, id: &JobId) -> Result<(), DomainError> {
        match self.latest(id).await {
            Ok(_) => {
                let code = DomainErrorCode::Conflict;
                Err(job_error(code, "A job with this id exists", id, []))
            }
            Err(error) if error.code == DomainErrorCode::NotFound => Ok(()),
            Err(error) => Err(error),
        }
    }

    /// A stored draft; `INVALID_TRANSITION` when the job is something else (a draft already pasted or
    /// started).
    async fn draft(&self, id: &JobId) -> Result<Job, DomainError> {
        let job = self.latest(id).await?;
        if is_draft(&job) {
            return Ok(job);
        }
        let message = "The job is not waiting for Start (any more)";
        Err(refused_in_status(message, &job))
    }
}

fn is_draft(job: &Job) -> bool {
    job.status == JobStatus::Draft && job.draft.is_some()
}

/// Whether two drafts hold the same: a clipboard draft the same sources in the same order (it may gain
/// sources), a plan template always (it never changes).
fn has_same_sources(one: &Job, other: &Job) -> bool {
    match (one.draft.as_deref(), other.draft.as_deref()) {
        (Some(JobDraft::Transfer(one)), Some(JobDraft::Transfer(other))) => {
            one.sources == other.sources
        }
        (Some(JobDraft::PlanTemplate(_)), Some(JobDraft::PlanTemplate(_))) => true,
        _ => false,
    }
}
