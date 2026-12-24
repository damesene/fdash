//! Counterpart of `packages/application/src/jobs/recorded-steps.ts`.

use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, JobId, RecordedStep};

use crate::ports::{JobRepository, RecordedStepPage, RecordedStepPageRequest, RecordedStepSource};

/// Steps read per page where the core walks all recorded steps of a job itself (a retry).
const WALK_PAGE_SIZE: usize = 1000;

/// The stored steps of a job, read page by page when a worker asks (F-07).
#[derive(Debug, Clone)]
pub struct StoredSteps {
    pub jobs: Arc<dyn JobRepository>,
    pub job_id: JobId,
}

#[async_trait]
impl RecordedStepSource for StoredSteps {
    async fn page(
        &self,
        request: RecordedStepPageRequest,
    ) -> Result<RecordedStepPage, DomainError> {
        self.jobs.recorded_steps(&self.job_id, request).await
    }
}

/// Visits every recorded step of a job, one page at a time, so they are never all in memory at once.
pub(crate) async fn for_each_recorded_step(
    jobs: &dyn JobRepository,
    job_id: &JobId,
    mut visit: impl FnMut(RecordedStep) + Send,
) -> Result<(), DomainError> {
    let mut after = None;
    loop {
        let limit = WALK_PAGE_SIZE;
        let page = RecordedStepPageRequest { after, limit };
        let RecordedStepPage { steps, more } = jobs.recorded_steps(job_id, page).await?;
        after = steps.last().map(|step| step.step_ref.clone());
        steps.into_iter().for_each(&mut visit);
        if !more || after.is_none() {
            return Ok(());
        }
    }
}
