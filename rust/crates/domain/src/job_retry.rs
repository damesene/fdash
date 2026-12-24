//! Counterpart of `packages/domain/src/job-retry.ts`.
//!
//! Retrying a failed job (owner decision 2026-12-21): a NEW job runs the failed job's plan again;
//! the failed job stays in the history with its error and points to its retry (`retried_as`), so
//! the jobs bar shows the new job only. `Failed` stays terminal: no transition leaves it.

use std::collections::BTreeSet;
use std::sync::Arc;

use crate::conflict::ConflictPolicy;
use crate::errors::{DomainError, DomainErrorCode};
use crate::ids::{JobId, PlanId};
use crate::job::{Job, JobKind, JobStatus};
use crate::job_step::StepRef;
use crate::operation::Operation;
use crate::plan::Plan;
use crate::step_intent::{BegunStep, IntendedStep};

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

/// The conflict policy of a retry. Items the failed run finished are at their targets now, so a
/// policy that would act on them again wrongly becomes `Skip`: `Rename` would make a second copy
/// of each, `Ask` would ask about each. The others stay, because they treat an item already done
/// correctly (written again with the same content, or left).
pub fn retry_conflict_policy(policy: ConflictPolicy) -> ConflictPolicy {
    match policy {
        ConflictPolicy::Ask | ConflictPolicy::Rename => ConflictPolicy::Skip,
        ConflictPolicy::Overwrite | ConflictPolicy::OverwriteIfNewer | ConflictPolicy::Skip => {
            policy
        }
    }
}

/// The plan a retry runs: the failed plan under a new id, without the operations listed in `done`
/// (ones that removed their source and finished, found by the caller from the recorded steps), and
/// with [`retry_conflict_policy`]. `VALIDATION_ERROR` when nothing is left to run.
pub fn build_retry_plan(
    failed: &Plan,
    id: PlanId,
    done: &BTreeSet<usize>,
) -> Result<Plan, DomainError> {
    let left = failed.without(done);
    if left.operations.is_empty() {
        return Err(DomainError::validation(
            "Everything of this job was done; nothing is left to retry",
        ));
    }
    Ok(Plan {
        id,
        conflict_policy: retry_conflict_policy(failed.conflict_policy),
        ..left
    })
}

/// What the retry gets from the failed run's records: the steps it began, under the numbers their
/// operations have in the retry's plan ([`build_retry_plan`] with the same `done`). So the retry
/// judges them as a resumed job does: a move that copied a file completely ends by removing the
/// source, and nothing without that proof is removed. A plugin operation runs again from its start.
pub fn carried_steps(
    failed: &Plan,
    done: &BTreeSet<usize>,
    begun: &[BegunStep],
) -> Vec<IntendedStep> {
    begun
        .iter()
        .filter_map(|step| carried_step(failed, done, step))
        .collect()
}

fn carried_step(failed: &Plan, done: &BTreeSet<usize>, step: &BegunStep) -> Option<IntendedStep> {
    // A ref this version cannot read proves nothing.
    let (index, relative) = step.step_ref.parts()?;
    let operation = failed.operations.get(index)?;
    if done.contains(&index) || matches!(operation, Operation::Plugin(_)) {
        return None;
    }
    let operation_index = index - done.range(..index).count();
    let from = operation.sources().first().unwrap_or(&step.target);
    Some(IntendedStep {
        operation_index,
        step_ref: StepRef::new(operation_index, &relative),
        source: from.descendant(&relative),
        target: step.target.clone(),
        intent: step.intent.clone(),
    })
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
