//! Counterpart of `packages/domain/src/job-retry.ts`.
//!
//! Retrying a failed job (owner decision 2026-12-21): a NEW job runs the failed job's plan again;
//! the failed job stays in the history with its error and points to its retry (`retried_as`), so
//! the jobs bar shows the new job only. `Failed` stays terminal: no transition leaves it.
//!
//! The retry goes on where the failed job stopped, as a resumed job does: it has the same operations
//! under the same numbers, gets every step the failed job recorded, and counts as its next attempt.

use std::collections::BTreeSet;
use std::sync::Arc;

use crate::conflict::ConflictPolicy;
use crate::errors::{DomainError, DomainErrorCode};
use crate::ids::{JobId, PlanId};
use crate::job::{Job, JobKind, JobStatus};
use crate::plan::Plan;

/// The plan of a job that can be retried now: a failed plan job.
pub fn check_retryable(job: &Job) -> Result<&Arc<Plan>, DomainError> {
    let job_id = ("jobId", job.id.as_str().into());
    if job.status != JobStatus::Failed {
        let message = format!("Only a failed job can be retried, not '{}'", job.status);
        return Err(
            DomainError::new(DomainErrorCode::InvalidTransition, message)
                .with_details([job_id, ("status", job.status.as_str().into())]),
        );
    }
    job.plan
        .as_ref()
        .filter(|_| job.kind == JobKind::Plan)
        .ok_or_else(|| {
            let message = "Only a job that runs a plan can be retried";
            DomainError::new(DomainErrorCode::Unsupported, message).with_details([job_id])
        })
}

/// The conflict policy of a retry (brief 5.4): `Ask` and `Rename` become `Skip`, so it neither asks
/// about nor makes another copy of an item it cannot prove to be the failed job's own.
pub fn retry_conflict_policy(policy: ConflictPolicy) -> ConflictPolicy {
    match policy {
        ConflictPolicy::Ask | ConflictPolicy::Rename => ConflictPolicy::Skip,
        ConflictPolicy::Overwrite | ConflictPolicy::OverwriteIfNewer | ConflictPolicy::Skip => {
            policy
        }
    }
}

/// The plan a retry runs: the failed one under a new id, with [`retry_conflict_policy`].
pub fn build_retry_plan(failed: &Plan, id: PlanId) -> Plan {
    Plan {
        id,
        conflict_policy: retry_conflict_policy(failed.conflict_policy),
        ..failed.clone()
    }
}

/// What of a retry's plan is still to do, for the checks a submitted plan gets: without the operations
/// in `ended`, whose sources may be gone. `VALIDATION_ERROR` when nothing is left.
pub fn remaining_plan(plan: &Plan, ended: &BTreeSet<usize>) -> Result<Plan, DomainError> {
    let left = plan.without(ended);
    if left.operations.is_empty() {
        return Err(DomainError::validation(
            "Everything of this job was done; nothing is left to retry",
        ));
    }
    Ok(left)
}

/// The failed job marked as retried by `retry_id` (it leaves the jobs bar, stays in the history).
pub fn mark_retried(job: &Job, retry_id: JobId) -> Result<Job, DomainError> {
    check_retryable(job)?;
    if let Some(retried_as) = &job.retried_as {
        let message = "This job was retried already";
        return Err(
            DomainError::new(DomainErrorCode::Conflict, message).with_details([
                ("jobId", job.id.as_str().into()),
                ("retriedAs", retried_as.as_str().into()),
            ]),
        );
    }
    Ok(Job {
        retried_as: Some(retry_id),
        ..job.clone()
    })
}
