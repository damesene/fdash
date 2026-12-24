//! Counterpart of `FakeJobScheduler` in `fake-job-control.ts`.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use fdash_domain::{
    DomainError, DomainErrorCode, IntendedStep, Job, JobId, JobStatus, Plan, consume_draft,
    mark_retried,
};

use super::Recording;
use super::recording::lock;
use crate::ports::{DraftChange, JobListFilter, JobOwner, JobRepository, JobScheduler};
use crate::{JobAnswer, JobView};

/// Records what use cases ask the scheduler to do. Like the real scheduler it saves submitted jobs
/// (once per id), drafts and pasted or started drafts, and deletes discarded ones in the given
/// repository, but it never runs a job or changes a status otherwise.
#[derive(Debug)]
pub struct FakeJobScheduler {
    jobs: Arc<dyn JobRepository>,
    pub submitted: Recording<Job>,
    pub cancelled: Recording<JobId>,
    pub answers: Recording<(JobId, JobAnswer)>,
    /// Live states a test sets up.
    pub live_jobs: Mutex<HashMap<JobId, JobView>>,
}

impl FakeJobScheduler {
    pub fn new(jobs: Arc<dyn JobRepository>) -> Self {
        Self {
            jobs,
            submitted: Recording::default(),
            cancelled: Recording::default(),
            answers: Recording::default(),
            live_jobs: Mutex::default(),
        }
    }

    async fn draft(&self, id: &JobId) -> Result<Job, DomainError> {
        let job = self.jobs.get(id).await?;
        if job.status != JobStatus::Draft {
            let code = DomainErrorCode::InvalidTransition;
            return Err(DomainError::new(code, "Not a draft"));
        }
        Ok(job)
    }
}

#[async_trait]
impl JobScheduler for FakeJobScheduler {
    async fn submit(&self, job: Job) -> Result<Job, DomainError> {
        if let Ok(known) = self.jobs.get(&job.id).await {
            return Ok(known);
        }
        self.jobs.save(&job).await?;
        self.submitted.push(job.clone());
        Ok(job)
    }

    async fn create_draft(&self, job: Job) -> Result<Job, DomainError> {
        if self.jobs.get(&job.id).await.is_ok() {
            return Err(DomainError::new(DomainErrorCode::Conflict, "Id taken"));
        }
        self.jobs.save(&job).await?;
        Ok(job)
    }

    async fn update_draft(&self, id: &JobId, change: DraftChange<'_>) -> Result<Job, DomainError> {
        let changed = change(&self.draft(id).await?)?;
        self.jobs.save(&changed).await?;
        Ok(changed)
    }

    async fn consume_draft(&self, based_on: &Job, plan: Arc<Plan>) -> Result<Job, DomainError> {
        let draft = self.draft(&based_on.id).await?;
        let queued = consume_draft(&draft, plan, 0)?;
        self.jobs.save(&queued).await?;
        self.submitted.push(queued.clone());
        Ok(queued)
    }

    async fn resume(&self, id: &JobId) -> Result<Job, DomainError> {
        self.jobs.get(id).await
    }

    async fn retry(
        &self,
        failed_id: &JobId,
        retry: Job,
        carried: &[IntendedStep],
    ) -> Result<Job, DomainError> {
        let failed = self.jobs.get(failed_id).await?;
        let marked = mark_retried(&failed, retry.id.clone())?;
        self.jobs.save(&marked).await?;
        self.jobs.save_intents(&retry.id, carried).await?;
        self.submit(retry).await
    }

    async fn discard(&self, id: &JobId) -> Result<(), DomainError> {
        self.jobs.delete(id).await
    }

    async fn expire_drafts(&self, created_before: i64) -> Result<usize, DomainError> {
        let drafts = JobListFilter {
            owner: JobOwner::All,
            statuses: Some(vec![JobStatus::Draft]),
            limit: None,
        };
        let mut old = self.jobs.list(drafts).await?;
        old.retain(|job| job.created_at < created_before);
        for job in &old {
            self.jobs.delete(&job.id).await?;
        }
        Ok(old.len())
    }

    async fn cancel(&self, id: &JobId) -> Result<(), DomainError> {
        self.cancelled.push(id.clone());
        Ok(())
    }

    async fn answer(&self, id: &JobId, answer: JobAnswer) -> Result<(), DomainError> {
        self.answers.push((id.clone(), answer));
        Ok(())
    }

    fn live(&self, id: &JobId) -> Option<JobView> {
        lock(&self.live_jobs).get(id).cloned()
    }
}
