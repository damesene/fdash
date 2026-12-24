//! Counterpart of `packages/job-runtime/src/executor/transfer.ts`.

use fdash_domain::{DomainError, Entry, EntryKind, VfsPath};

use super::conflict_resolver::{Decision, Destination, Taking};
use super::earlier_attempts::{Begun, Ended};
use super::execution_state::{ExecutionState, SkipReason};
use super::into_itself::{TargetFolders, TransferMode};
use super::item_steps::{can_copy, may_hold_items};
use super::resumed_step::{Remaining, remaining_of};
use super::step_window::{PlacedTarget, PreparedStep, StepAction, Tally};
use super::transfer_item::{Item, Transfer};

/// Copy or move of one operation (brief 7.5): folders are walked depth first and merged into
/// existing folders, files go through a partial file renamed into place, symlinks are recreated only
/// when their target stays in the target's root. A move on one device is a single rename; across
/// devices it is copy, sync, verify, delete, file by file, so a cancelled or crashed move never
/// loses a file. Files and links are prepared here and run by the `StepWindow`.
pub(super) fn transfer(
    state: &mut ExecutionState<'_>,
    index: usize,
    mode: TransferMode,
    from: &VfsPath,
    to: &VfsPath,
) -> Result<(), DomainError> {
    let mut work = Transfer {
        state,
        index,
        mode,
        target_folders: TargetFolders::new(),
        marker: None,
    };
    let whole = Item::new(
        index,
        from.clone(),
        to.clone(),
        Vec::new(),
        Tally::default(),
    );
    let transferred = work.transfer_item(&whole);
    work.state.remove_marker(work.marker);
    transferred
}

impl Transfer<'_, '_> {
    pub(super) fn transfer_item(&mut self, item: &Item) -> Result<(), DomainError> {
        let state = &mut *self.state;
        state.check_cancelled()?;
        if let Some(ended) = state.ended_before(&item.step_ref) {
            if ended == Ended::Skipped {
                item.tally.set_partly();
                state.items_skipped += 1;
            }
            state.progress.add_items(1);
            return Ok(());
        }
        state.settle(&item.from)?;
        let begun = state.begun_before(&item.step_ref);
        if let Some(Begun { target, .. }) = begun {
            state.settle(target)?;
        }
        let mut source = state.stat(&item.from);
        if self.mode == TransferMode::Move && item.is_whole() {
            state.settle_items_in(&mut source)?;
        }
        if let Some(begun @ Begun { target, intent }) = begun {
            let taking = self.taking();
            let remaining = remaining_of(self.state, &item.step_ref, begun, &source, taking)?;
            if self.finish_resumed(item, target, intent, &remaining, source.as_ref().ok())? {
                return Ok(());
            }
            if let Remaining::Into(target) = remaining {
                return self.transfer_folder(item, &source?, &target, true);
            }
        }
        let source = source?;
        // The user skipped a name the target cannot store (G45); the scan did not count it.
        let Some(to) = self.state.target_name(&item.from, &item.requested)? else {
            return self.skip(item, &item.requested, None, SkipReason::Chosen);
        };
        if source.kind == EntryKind::Directory {
            return self.transfer_folder(item, &source, &to, false);
        }
        self.state.settle(&to)?;
        self.transfer_leaf(item, source, to)
    }

    /// A file, a link or another item without contents: decided here, done by the window.
    fn transfer_leaf(&mut self, item: &Item, entry: Entry, to: VfsPath) -> Result<(), DomainError> {
        let moves = self.mode == TransferMode::Move;
        let renames = moves && self.state.input.roots.same_device(&item.from, &to);
        // An item that cannot be made at the target is skipped with a warning; nobody is asked about it.
        let decision = if renames || can_copy(self.state, &entry, &to) {
            self.state.decide(&entry, &to, self.taking())?
        } else {
            Decision::Write(Destination::free(to.clone()))
        };
        let destination = match decision {
            Decision::Write(destination) => destination,
            Decision::Skip(reason) => return self.skip(item, &to, Some(&entry), reason),
        };
        // The items of a folder being walked are named through it, never through a link in it.
        let goes_alone = item.is_whole()
            && (may_hold_items(&entry)
                || destination.existing.as_ref().is_some_and(may_hold_items));
        let step = PreparedStep {
            operation_index: self.index,
            step_ref: item.step_ref.clone(),
            source: entry,
            target: PlacedTarget {
                to: destination.to,
                asked: to,
                overwrite: destination.overwrite,
            },
            replaced: destination.existing,
            tally: item.tally.clone(),
            action: if renames {
                StepAction::Move
            } else {
                StepAction::Copy
            },
            removes_source: moves,
        };
        self.state.add_whole_step(step, goes_alone)
    }

    pub(super) fn taking(&self) -> Taking {
        match self.mode {
            TransferMode::Copy => Taking::Copy,
            TransferMode::Move => Taking::Move,
        }
    }
}
