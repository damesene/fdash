//! Counterpart of `packages/job-runtime/src/executor/finish-resumed.ts`.

use fdash_domain::{DomainError, Entry, StepIntent, VfsPath};

use super::execution_state::StepPaths;
use super::into_itself::TransferMode;
use super::resumed_step::Remaining;
use super::same_contents::same_contents;
use super::step_window::{PlacedTarget, PreparedStep, StepAction};
use super::transfer_item::{Item, Transfer};

impl Transfer<'_, '_> {
    /// Ends a step that an earlier attempt did (almost); false when the item still has to go. An
    /// item at the target that only looks like the copy is compared with the source first: when it
    /// holds something else it is somebody's own, and the conflict policy decides about it.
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
            Remaining::Done => {
                self.report_done(item, target, intent, source.is_some());
                return Ok(true);
            }
            Remaining::Compare(copy) => copy,
        };
        let Some(source) = source else {
            return Ok(false);
        };
        if !same_contents(self.state, source, copy)? {
            return Ok(false);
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
