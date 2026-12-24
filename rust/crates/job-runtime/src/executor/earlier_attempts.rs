//! Counterpart of `recorded` and `repeat` in `packages/job-runtime/src/executor/execution-state.ts`.

use fdash_domain::{RecordedOutcome, StepIntent, StepRef, VfsPath};

use super::execution_state::ExecutionState;

/// How a step ended in an earlier attempt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Ended {
    Done,
    Skipped,
}

/// A step an earlier attempt began and did not report as ended.
#[derive(Debug, Clone, Copy)]
pub(super) struct Begun<'a> {
    pub(super) target: &'a VfsPath,
    pub(super) intent: &'a StepIntent,
}

impl<'a> ExecutionState<'a> {
    /// Whether the step needs nothing any more. The only place where the record of an earlier attempt is
    /// taken for the end of a step.
    pub(super) fn ended_before(&self, step_ref: &StepRef) -> Option<Ended> {
        match self.recorded(step_ref)? {
            RecordedOutcome::Done { .. } => Some(Ended::Done),
            RecordedOutcome::Skipped => Some(Ended::Skipped),
            RecordedOutcome::Started { .. } => None,
        }
    }

    /// What is left of such a step tells `remaining_of`.
    pub(super) fn begun_before(&self, step_ref: &StepRef) -> Option<Begun<'a>> {
        match self.recorded(step_ref)? {
            RecordedOutcome::Started { target, intent } => Some(Begun { target, intent }),
            RecordedOutcome::Done { .. } | RecordedOutcome::Skipped => None,
        }
    }

    pub(super) fn is_recorded(&self, step_ref: &StepRef) -> bool {
        self.recorded(step_ref).is_some()
    }

    /// Whether an earlier attempt recorded a step for an item in the folder of this one.
    pub(super) fn has_steps_below(&self, folder: &StepRef) -> bool {
        let recorded = self.input.recorded_steps;
        recorded.keys().any(|step_ref| step_ref.is_below(folder))
    }

    /// What an earlier attempt recorded about a step, if that still counts. To do a step or not, ask
    /// the functions above.
    pub(super) fn recorded(&self, step_ref: &StepRef) -> Option<&'a RecordedOutcome> {
        if self.repeated.contains(step_ref) {
            return None;
        }
        self.input.recorded_steps.get(step_ref)
    }

    /// The result of a step recorded as done is gone, so it is decided and done afresh.
    pub(super) fn repeat(&mut self, step_ref: &StepRef) {
        self.repeated.insert(step_ref.clone());
    }
}
