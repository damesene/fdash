//! Runs a plan from its scan to its outcome.

use fdash_domain::{DomainError, DomainErrorCode, JobResult, Operation, StepRef, VfsPath};
use fdash_json::{Json, from_integer};

use super::done_steps::check_done_steps;
use super::earlier_attempts::Ended;
use super::execution_state::ExecutionState;
use super::into_itself::TransferMode;
use super::plugin_operation::{no_plugins, run_plugin_operation};
use super::scanner::{PlanTotals, scan_plan};
use super::transfer::transfer;
use super::types::{ExecutionInput, ExecutionOutcome, ExecutionStatus};

/// Executes a validated plan inside a worker (brief 7.5): a cancellable scan phase for totals, a
/// free-space check, then every operation in order. The first failing step stops the job; steps
/// completed before stay recorded, so a resumed job continues after them (brief 7.4), once it
/// has seen that their results are still there (`check_done_steps`). Every
/// provider call resolves its paths inside their roots again, which is the re-validation before
/// each step.
pub fn execute_plan(input: &ExecutionInput<'_>) -> ExecutionOutcome {
    let mut state = ExecutionState::new(input);
    state.progress.flush();
    let ran = run_all(&mut state);
    state.tell_lost_parts();
    state.progress.flush();
    let result = JobResult {
        items_skipped: (state.items_skipped > 0).then_some(state.items_skipped),
        warnings: (!state.warnings.is_empty()).then_some(state.warnings),
        ..JobResult::default()
    };
    let status = match ran {
        Ok(()) => ExecutionStatus::Succeeded,
        Err(error) if error.code == DomainErrorCode::Cancelled => ExecutionStatus::Cancelled,
        Err(error) => ExecutionStatus::Failed(error),
    };
    ExecutionOutcome { status, result }
}

fn run_all(state: &mut ExecutionState<'_>) -> Result<(), DomainError> {
    let is_plugin = |operation: &Operation| matches!(operation, Operation::Plugin(_));
    if state.input.plugins.is_none() && state.input.plan.operations.iter().any(is_plugin) {
        return Err(no_plugins());
    }
    if state.input.continues {
        check_done_steps(state)?;
    }
    let totals = scan_plan(state)?;
    check_free_space(state, &totals)?;
    state.progress.start_working(totals.items, totals.bytes);
    let ran = run_operations(state);
    // The files prepared before a failing operation come before it, so they are done first.
    state.run_steps().and(ran)
}

fn run_operations(state: &mut ExecutionState<'_>) -> Result<(), DomainError> {
    // Steps ended whose report may not be stored yet.
    let mut changed = false;
    for (index, operation) in state.input.plan.operations.iter().enumerate() {
        match state.ended_before(&StepRef::new(index, &[])) {
            Some(Ended::Done) => continue,
            Some(Ended::Skipped) => {
                state.items_skipped += 1;
                continue;
            }
            None => {}
        }
        state.check_cancelled()?;
        // These prepare their steps for the window; every other operation waits for those before.
        let is_grouped = matches!(
            operation,
            Operation::Copy { .. } | Operation::Move { .. } | Operation::Rename { .. }
        );
        if !is_grouped {
            state.run_steps()?;
        }
        match operation {
            Operation::Copy { from, to } => transfer(state, index, TransferMode::Copy, from, to)?,
            Operation::Move { from, to } => transfer(state, index, TransferMode::Move, from, to)?,
            Operation::Mkdir { path } => state.make_folder(index, path)?,
            Operation::Rename { path, new_name } => state.rename_item(index, path, new_name)?,
            Operation::WriteFile { path, content } => {
                state.write_small_file(index, path, content)?;
            }
            Operation::EditFile(edit) => state.edit_file(index, edit)?,
            Operation::Plugin(operation) => run_plugin_operation(state, index, operation)?,
            Operation::Delete { path } => {
                // Recording it stored what the steps before reported.
                let was_recorded = state.delete_item(index, path, changed)?;
                changed &= !was_recorded;
                continue;
            }
        }
        changed = true;
    }
    Ok(())
}

/// The space where `target` will be: another disk may be mounted in a folder of the root. A folder that the
/// plan makes first is not there yet, so the nearest one above it answers.
fn free_space_for(
    state: &ExecutionState<'_>,
    target: &VfsPath,
) -> Result<Option<u64>, DomainError> {
    let provider = state.provider(target)?;
    let mut folder = target.parent().unwrap_or_else(|| target.root_path());
    loop {
        match (provider.free_space(&folder), folder.parent()) {
            (Err(error), Some(above)) if error.code == DomainErrorCode::NotFound => folder = above,
            (answer, _) => return answer,
        }
    }
}

/// Fails early with `NO_SPACE` when the bytes to copy into a root exceed its free space (brief 7.5),
/// for copies and for moves across devices, when the provider can tell.
fn check_free_space(state: &ExecutionState<'_>, totals: &PlanTotals) -> Result<(), DomainError> {
    let number = |bytes: u64| Json::Number(from_integer(i64::try_from(bytes).unwrap_or(i64::MAX)));
    for (target, needed) in totals.space_needed() {
        let free = free_space_for(state, target)?;
        if let Some(free) = free
            && free < needed
        {
            let message = "Not enough free space in the target";
            return Err(
                DomainError::new(DomainErrorCode::NoSpace, message).with_details([
                    ("path", target.to_string().into()),
                    ("neededBytes", number(needed)),
                    ("freeBytes", number(free)),
                ]),
            );
        }
    }
    Ok(())
}
