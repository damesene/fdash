//! Counterpart of `packages/application/src/use-cases/job-queries.ts`.

use fdash_domain::{DomainError, JobId, JobStatus, UserIdentity};

use super::not_ported::not_ported;
use crate::JobView;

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
        not_ported("ListJobs", (&self.deps, identity, statuses)).await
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
        not_ported("GetJob", (&self.deps, identity, id)).await
    }
}
