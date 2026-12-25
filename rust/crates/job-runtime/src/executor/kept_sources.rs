//! The items that stay where they are, because their step was skipped or its result is gone.

use std::collections::HashSet;
use std::iter;

use fdash_domain::{Operation, Plan, RecordedOutcome, StepRef, VfsPath, loose_path_key};

use super::types::{ExecutionInput, RecordedSteps};

/// Items left where they are because their step was skipped, or because its result is no longer what
/// the job made: the copy, the move or the archive a later operation relies on does not exist. Such an
/// item may be the only one left, so nothing deletes or replaces it.
///
/// In a first attempt these are the items the job itself could not take (`keep`); one skipped by the
/// user's conflict policy is not among them, because the plan then says what a later delete does. In
/// an attempt after an earlier one every skipped item is (`skipped`): files change between the two, so
/// a skip proves no other copy, whatever attempt decided it.
///
/// A plugin operation that skipped anything keeps all its inputs in every attempt: a file left out of an
/// unpacked archive may exist only in it, and an archive that was not written has none of the originals.
///
/// Names are compared without case and composition, so two items may count as one: then one more is
/// kept. An item that a later step moves elsewhere is not followed.
#[derive(Debug)]
pub(super) struct KeptSources<'a> {
    plan: &'a Plan,
    continues: bool,
    /// Steps of earlier attempts, until the first question comes.
    unread: Option<&'a RecordedSteps>,
    items: HashSet<String>,
    /// Every folder above one of the items.
    above: HashSet<String>,
}

impl<'a> KeptSources<'a> {
    pub(super) fn new(input: &ExecutionInput<'a>) -> Self {
        Self {
            plan: input.plan,
            continues: input.continues,
            unread: input.continues.then_some(input.recorded_steps),
            items: HashSet::new(),
            above: HashSet::new(),
        }
    }

    /// The step was skipped by the conflict policy or the user.
    pub(super) fn skipped(&mut self, step_ref: &StepRef) {
        let operation = step_ref.parts().map(|(index, _)| index);
        let operation = operation.and_then(|index| self.plan.operations.get(index));
        if self.continues || matches!(operation, Some(Operation::Plugin(_))) {
            self.keep(step_ref);
        }
    }

    /// The job itself did not do the step: its source stays, in any attempt.
    pub(super) fn keep(&mut self, step_ref: &StepRef) {
        for item in self.sources_of(step_ref) {
            self.keep_item(&item);
        }
    }

    pub(super) fn keep_item(&mut self, item: &VfsPath) {
        self.items.insert(loose_path_key(item));
        self.above.extend(folders_above(item));
    }

    /// What the step took or read, at the place it had then.
    pub(super) fn sources_of(&self, step_ref: &StepRef) -> Vec<VfsPath> {
        let Some((index, relative)) = step_ref.parts() else {
            return Vec::new();
        };
        match self.plan.operations.get(index) {
            // Its steps are named by the path below its source; those of a plugin by its outputs.
            Some(Operation::Copy { from, .. } | Operation::Move { from, .. }) => {
                vec![from.descendant(&relative)]
            }
            Some(operation) => operation.sources().to_vec(),
            None => Vec::new(),
        }
    }

    /// Whether `path` is a kept item, holds one or lies in one.
    pub(super) fn has(&mut self, path: &VfsPath) -> bool {
        for (step_ref, outcome) in self.unread.take().into_iter().flatten() {
            if *outcome == RecordedOutcome::Skipped {
                self.keep(step_ref);
            }
        }
        if self.items.is_empty() {
            return false;
        }
        let key = loose_path_key(path);
        self.items.contains(&key)
            || self.above.contains(&key)
            || folders_above(path).any(|folder| self.items.contains(&folder))
    }
}

fn folders_above(path: &VfsPath) -> impl Iterator<Item = String> {
    iter::successors(path.parent(), VfsPath::parent).map(|folder| loose_path_key(&folder))
}
