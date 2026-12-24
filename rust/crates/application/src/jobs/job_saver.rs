//! Counterpart of `packages/application/src/jobs/job-saver.ts`: how the coordinator stores job
//! states. Every state is saved before it is published. When saving a job that leaves memory fails,
//! its new state is kept as unsaved: it is published anyway and later reads start from it, so the job
//! is never stuck in a stored status that no longer holds. The next successful save clears it.

use fdash_domain::{DomainError, Job, JobId, JobStatus};

use super::coordination::Coordination;
use super::job_rules::settle;
use crate::ports::error_field;

impl Coordination {
    /// The latest state of a job: what is in memory wins over the store.
    pub(super) async fn latest(&self, id: &JobId) -> Result<Job, DomainError> {
        let current = self.state().current(id).cloned();
        match current {
            Some(job) => Ok(job),
            None => self.deps.jobs.get(id).await,
        }
    }

    /// Saves `job` and publishes it; a failure is logged and returned, nothing is published.
    pub(super) async fn save(&self, job: &Job) -> Result<(), DomainError> {
        if let Err(error) = self.deps.jobs.save(job).await {
            let fields = [
                ("jobId", job.id.as_str().into()),
                ("status", job.status.as_str().into()),
                ("error", error_field(&error)),
            ];
            self.deps.logger.error("Cannot save a job", fields);
            return Err(error);
        }
        self.state().unsaved.remove(&job.id);
        self.publish_job(job);
        Ok(())
    }

    /// Moves `job` to `to` and saves it; a failed transition or save is returned.
    pub(super) async fn transition_and_save(
        &self,
        job: &Job,
        to: JobStatus,
    ) -> Result<Job, DomainError> {
        let next = settle(job, to, self.deps.clock.now(), None)?;
        self.save(&next).await?;
        Ok(next)
    }

    /// Moves a job that leaves memory to its next status, kept as unsaved when it cannot be saved.
    /// `None` when the transition itself is invalid.
    pub(super) async fn settle_and_remember(
        &self,
        job: &Job,
        to: JobStatus,
        error: Option<DomainError>,
    ) -> Option<Job> {
        let next = match settle(job, to, self.deps.clock.now(), error) {
            Ok(next) => next,
            Err(error) => {
                self.log_bad_status(job, to, &error);
                return None;
            }
        };
        if self.save(&next).await.is_err() {
            let mut state = self.state();
            state.unsaved.insert(next.id.clone(), next.clone());
            drop(state);
            self.publish_job(&next);
        }
        Some(next)
    }

    pub(super) fn log_bad_status(&self, job: &Job, to: JobStatus, error: &DomainError) {
        let fields = [
            ("jobId", job.id.as_str().into()),
            ("to", to.as_str().into()),
            ("error", error_field(error)),
        ];
        let message = "A job cannot change its status";
        self.deps.logger.error(message, fields);
    }
}
