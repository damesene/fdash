//! Counterpart of `packages/job-runtime/src/executor/done-steps.ts`: where the results of finished steps
//! and what they were made of are now, wherever later steps took them.

use std::collections::HashMap;

use fdash_domain::{Operation, StepRef, VfsPath};

use super::super::found_items::Found;
use super::super::later_changes::Followed;
use super::DoneSteps;

/// What is now at the place where a result of the job is.
#[derive(Debug)]
pub(super) struct ResultNow {
    pub(super) found: Found,
    /// A later step took it there.
    was_moved: bool,
}

impl ResultNow {
    /// Gone from where it was made, so it can be made there again.
    pub(super) fn can_be_repeated(&self) -> bool {
        self.found == Found::Missing && !self.was_moved
    }
}

impl<'a> DoneSteps<'_, 'a> {
    /// A result that is gone and cannot be made again.
    pub(super) fn report_gone(&mut self, index: usize, step_ref: &StepRef, target: &VfsPath) {
        self.keep(index, step_ref);
        if self.reported.insert(index) {
            let message = "Made before, but gone now, and cannot be made again";
            self.state.warn(message, target);
        }
    }

    pub(super) fn keep(&mut self, index: usize, step_ref: &StepRef) {
        for path in self.sources_now(index, step_ref) {
            self.state.kept.keep_item(&path);
        }
    }

    /// Where the sources of a step are now, those that no later step ended.
    pub(super) fn sources_now(&mut self, index: usize, step_ref: &StepRef) -> Vec<VfsPath> {
        let mut paths = Vec::new();
        for source in self.state.kept.sources_of(step_ref) {
            let is_there = match self.found.entry(self.state, &source) {
                Found::Unknown => true,
                Found::Missing => false,
                Found::Item(found) => !self.later.replaced(&found, index),
            };
            if is_there {
                paths.push(source);
                continue;
            }
            match self.follow(&source, index) {
                Followed::At { path, .. } => paths.push(path),
                // A copy that the job deleted since: what it was made of may be all that is left.
                Followed::Spent => {
                    for (maker, step_ref) in self.made_by(&source, index) {
                        paths.extend(self.sources_now(maker, step_ref));
                    }
                }
            }
        }
        paths
    }

    /// The copies before operation `index` that ended at `path`.
    fn made_by(&mut self, path: &VfsPath, index: usize) -> Vec<(usize, &'a StepRef)> {
        let makers = self.makers.take().unwrap_or_else(|| self.find_makers());
        let made_by = makers.get(path).into_iter().flatten();
        let before = made_by.filter(|(maker, _)| *maker < index);
        let before = before.copied().collect();
        self.makers = Some(makers);
        before
    }

    fn find_makers(&self) -> HashMap<&'a VfsPath, Vec<(usize, &'a StepRef)>> {
        let mut makers: HashMap<_, Vec<_>> = HashMap::new();
        for (index, refs) in &self.done {
            let operation = self.state.input.plan.operations.get(*index);
            if !matches!(operation, Some(Operation::Copy { .. })) {
                continue;
            }
            for step_ref in refs {
                if let Some(target) = self.done_target(step_ref) {
                    makers.entry(target).or_default().push((*index, *step_ref));
                }
            }
        }
        makers
    }

    /// What is at the place where the result of an operation is now; `None` when a later step used it
    /// up.
    pub(super) fn result(&mut self, path: &VfsPath, index: usize) -> Option<ResultNow> {
        match self.follow(path, index) {
            Followed::Spent => None,
            Followed::At { path, was_moved } => {
                let found = self.found.entry(self.state, &path);
                Some(ResultNow { found, was_moved })
            }
        }
    }

    fn follow(&mut self, path: &VfsPath, index: usize) -> Followed {
        let Self {
            state,
            found,
            later,
            ..
        } = self;
        let is_there = |path: &VfsPath| found.entry(state, path) != Found::Missing;
        later.follow(path, index, is_there)
    }
}
