//! Counterpart of `packages/job-runtime/src/executor/plan-executor.ts`.

use fdash_domain::{DomainError, DomainErrorCode};

use super::types::{ExecutionInput, ExecutionOutcome};

/// Runs a validated plan (brief 7.5). Not written yet.
pub fn execute_plan(_input: &ExecutionInput<'_>) -> ExecutionOutcome {
    let message = "The Rust worker cannot execute plans yet";
    ExecutionOutcome::failed(DomainError::new(DomainErrorCode::Unsupported, message))
}
