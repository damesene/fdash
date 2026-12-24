//! Counterpart of `packages/application/src/jobs/recorded-steps.ts`.

use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, JobId};

use crate::ports::{JobRepository, RecordedStepPage, RecordedStepPageRequest, RecordedStepSource};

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
