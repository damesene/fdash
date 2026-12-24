//! Counterpart of `packages/job-runtime/src/executor/finish-resumed.ts`.

use fdash_domain::{DomainError, Entry, StepIntent, StepRef, VfsPath};

use super::execution_state::{ExecutionState, StepPaths};
use super::into_itself::TransferMode;
use super::resumed_step::Remaining;
use super::same_contents::{Comparison, compare_contents};
use super::step_window::{PlacedTarget, PreparedStep, StepAction};
use super::transfer_item::{Item, Transfer};

impl ExecutionState<'_> {
    /// Another item has the name of the one the job began to take: it stays, and no later operation
    /// deletes it.
    pub(super) fn leave_other(&mut self, step_ref: &StepRef, path: &VfsPath, target: &VfsPath) {
        self.kept.keep(step_ref);
        let message = format!(
            "Left alone, because it may not be the item the job began to move to {target} (compare the two, and move it again if it is still needed)"
        );
        self.warn(&message, path);
    }
}

impl Transfer<'_, '_> {
    /// Ends a step that an earlier attempt did (almost); false when the item still has to go. An
    /// item at the target that only looks like the copy is compared with the source first: when it
    /// holds something else, or cannot be read, it is somebody's own, and the conflict policy decides
    /// about it.
    pub(super) fn finish_resumed(
        &mut self,
        item: &Item,
        target: &VfsPath,
        intent: &StepIntent,
        remaining: &Remaining,
        source: Option<&Entry>,
    ) -> Result<bool, DomainError> {
        let copy = match remaining {
            Remaining::Into(_) | Remaining::Again => return Ok(false),
            // A copy takes what is at the source now.
            Remaining::Other if self.mode == TransferMode::Copy => return Ok(false),
            Remaining::Done if source.is_none() => {
                self.report_done(item, target, intent, false);
                return Ok(true);
            }
            // Done or not, another item has its name by now.
            Remaining::Done | Remaining::Other => {
                self.leave_source(item, target, intent);
                return Ok(true);
            }
            Remaining::Compare(copy) => copy,
        };
        let Some(source) = source else {
            return Ok(false);
        };
        if compare_contents(self.state.input, source, copy)? != Comparison::Same {
            // A new item of the same size and time under the old name does not replace what was taken.
            let is_other = self.mode == TransferMode::Move
                && (intent.source.may_be_other_item(source) || intent.may_have_gone(copy));
            if is_other {
                self.leave_source(item, target, intent);
            }
            return Ok(is_other);
        }
        if self.mode == TransferMode::Copy {
            self.report_done(item, target, intent, true);
            return Ok(true);
        }
        self.state.add_step(PreparedStep {
            operation_index: self.index,
            step_ref: item.step_ref.clone(),
            source: source.clone(),
            target: PlacedTarget {
                to: target.clone(),
                asked: item.requested.clone(),
                overwrite: true,
            },
            // The copy is the step's own, not something it would replace.
            replaced: None,
            tally: item.tally.clone(),
            action: StepAction::Finish(copy.clone()),
            removes_source: true,
        })?;
        Ok(true)
    }

    /// Ends the step without the item its source's name holds now.
    fn leave_source(&mut self, item: &Item, target: &VfsPath, intent: &StepIntent) {
        item.tally.set_partly();
        self.state.leave_other(&item.step_ref, &item.from, target);
        self.report_done(item, target, intent, true);
    }

    fn report_done(
        &mut self,
        item: &Item,
        target: &VfsPath,
        intent: &StepIntent,
        is_source_there: bool,
    ) {
        let state = &mut *self.state;
        let started = state.start_step(self.index, &item.step_ref, Some(&item.from), None);
        let bytes = intent.source.size.unwrap_or(0);
        // The scan counted the bytes of a source it found.
        if is_source_there {
            state.progress.add_bytes(bytes);
        }
        state.finish_step(&started, StepPaths::between(&item.from, target), bytes);
    }
}
