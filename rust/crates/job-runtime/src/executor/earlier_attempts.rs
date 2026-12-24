//! Counterpart of `recorded` in `packages/job-runtime/src/executor/execution-state.ts`.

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

    fn recorded(&self, step_ref: &StepRef) -> Option<&'a RecordedOutcome> {
        self.input.recorded_steps.get(step_ref)
    }
}
