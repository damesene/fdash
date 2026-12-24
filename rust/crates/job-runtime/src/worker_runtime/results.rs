//! Counterpart of the `result` messages in `packages/job-runtime/src/worker-runtime.ts`.

use fdash_contracts::{WorkerToSupervisorResult, WorkerToSupervisorResultStatus};
use fdash_core_api::wire::{error_to_dto, result_to_dto};
use fdash_domain::{DomainError, JobResult};

use crate::executor::{ExecutionOutcome, ExecutionStatus};

fn result(status: WorkerToSupervisorResultStatus) -> WorkerToSupervisorResult {
    WorkerToSupervisorResult {
        status,
        result: None,
        error: None,
        plugin_output: None,
    }
}

pub(crate) fn cancelled() -> WorkerToSupervisorResult {
    result(WorkerToSupervisorResultStatus::Cancelled)
}

pub(crate) fn failed(error: &DomainError) -> WorkerToSupervisorResult {
    WorkerToSupervisorResult {
        error: Some(error_to_dto(error)),
        ..result(WorkerToSupervisorResultStatus::Failed)
    }
}

pub(crate) fn of_outcome(outcome: &ExecutionOutcome) -> WorkerToSupervisorResult {
    let ended = match &outcome.status {
        ExecutionStatus::Succeeded => result(WorkerToSupervisorResultStatus::Succeeded),
        ExecutionStatus::Cancelled => cancelled(),
        ExecutionStatus::Failed(error) => failed(error),
    };
    let summary = &outcome.result;
    WorkerToSupervisorResult {
        // Left out when there is nothing to say.
        result: (*summary != JobResult::default()).then(|| result_to_dto(summary)),
        ..ended
    }
}
