//! Counterpart of `packages/job-runtime/src/recorded-steps.ts`.

use fdash_contracts::WorkerRecordedStep;
use fdash_core_api::wire::recorded_step_from_dto;
use fdash_domain::DomainError;

use crate::executor::RecordedSteps;

/// Adds a page of recorded steps; fails when one of them is not valid.
pub(super) fn add_recorded(
    steps: &mut RecordedSteps,
    page: &[WorkerRecordedStep],
) -> Result<(), DomainError> {
    for step in page {
        let step = recorded_step_from_dto(step)?;
        steps.insert(step.step_ref, step.outcome);
    }
    Ok(())
}
