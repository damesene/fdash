//! Counterpart of `packages/job-runtime/src/executor/transfer-item.ts`.

use fdash_domain::{DomainError, Entry, EntryName, IntendedStep, StepIntent, StepRef, VfsPath};

use super::execution_state::{ExecutionState, SkipReason, StepPaths};
use super::folder_markers::FolderMarker;
use super::into_itself::{TargetFolders, TransferMode};
use super::step_window::Tally;

/// One copy or move operation being carried out.
#[derive(Debug)]
pub(super) struct Transfer<'s, 'a> {
    pub(super) state: &'s mut ExecutionState<'a>,
    pub(super) index: usize,
    pub(super) mode: TransferMode,
    pub(super) target_folders: TargetFolders,
    /// In the target folder of the whole operation (or below it) while its contents go there.
    pub(super) marker: Option<FolderMarker>,
}

/// One item of it: where it is, where it should go, and the folder it counts for.
#[derive(Debug)]
pub(super) struct Item {
    pub(super) from: VfsPath,
    pub(super) requested: VfsPath,
    pub(super) relative: Vec<EntryName>,
    pub(super) step_ref: StepRef,
    pub(super) tally: Tally,
}

impl Item {
    pub(super) fn new(
        operation_index: usize,
        from: VfsPath,
        requested: VfsPath,
        relative: Vec<EntryName>,
        tally: Tally,
    ) -> Self {
        Self {
            step_ref: StepRef::new(operation_index, &relative),
            from,
            requested,
            relative,
            tally,
        }
    }

    /// Whether it is what the operation names, not something below it.
    pub(super) fn is_whole(&self) -> bool {
        self.relative.is_empty()
    }
}

impl Transfer<'_, '_> {
    /// What is recorded of an item before it goes to `target`.
    pub(super) fn intended(&self, item: &Item, source: &Entry, target: &VfsPath) -> IntendedStep {
        IntendedStep {
            operation_index: self.index,
            step_ref: item.step_ref.clone(),
            source: item.from.clone(),
            target: target.clone(),
            intent: StepIntent::new(source, None, self.state.input.clock.now()),
        }
    }

    /// Records an item that stays where it is. `counted` is the item when the scan counted it.
    #[expect(
        clippy::unnecessary_wraps,
        reason = "it ends the item, like every other way"
    )]
    pub(super) fn skip(
        &mut self,
        item: &Item,
        target: &VfsPath,
        counted: Option<&Entry>,
        reason: SkipReason,
    ) -> Result<(), DomainError> {
        let started = self
            .state
            .start_step(self.index, &item.step_ref, Some(&item.from), None);
        let paths = StepPaths::between(&item.from, target);
        self.state.skip_step(&started, paths, reason);
        if let Some(entry) = counted {
            self.state.progress.add_items(1);
            self.state.progress.add_bytes(entry.size.unwrap_or(0));
        }
        item.tally.set_partly();
        Ok(())
    }
}
