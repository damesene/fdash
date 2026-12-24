//! Counterpart of `packages/application/src/use-cases/retry-job.ts`.

use fdash_domain::{DomainError, JobId, UserIdentity};

use super::not_ported::not_ported;
use crate::JobView;

use_case! {
    /// Retry of a failed job (owner decision 2026-12-21): a new job runs the failed job's plan again,
    /// checked like a submitted plan (rights, roots, plugins, paths may have changed, so a plugin plan
    /// whose inputs are gone fails here with the reason). The failed job stays in the history marked
    /// `retried_as`. Operations that removed their source and recorded a finished step are left out,
    /// and the conflict policy follows the domain's `retry_conflict_policy` (`Ask` and `Rename` become
    /// `Skip`), so items the failed run finished are not done again. What it began and did not end
    /// goes to the new job with its records, so a file it copied for a move and did not remove yet is
    /// finished with the same proof a resumed job needs, and not left in both places.
    ///
    /// Idempotent per failed job: a job retried already answers the job its retry created.
    RetryJob
}

impl RetryJob {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
    ) -> Result<JobView, DomainError> {
        not_ported("RetryJob", (&self.deps, identity, id)).await
    }
}
