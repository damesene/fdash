//! What later operations of the plan did to a path, as their steps recorded it.

use std::collections::{HashMap, HashSet};

use fdash_domain::{Entry, EntryName, Operation, RecordedOutcome, StepIntent, VfsPath, path_key};

use super::execution_state::is_case_sensitive;
use super::types::ExecutionInput;

/// An operation of an earlier attempt that took the item of a path away or put another one there.
#[derive(Debug, Clone)]
struct Change<'a> {
    index: usize,
    /// Not reported as ended: it may have happened or not.
    begun: Option<&'a StepIntent>,
    /// For an item taken away: where it went, `None` when it was deleted.
    to: Option<&'a VfsPath>,
    /// Everything below the path went or came with it.
    is_tree: bool,
}

/// By the key of a path.
type Changes<'a> = HashMap<String, Vec<Change<'a>>>;

/// A change of a path or of the folder `above` levels over it.
#[derive(Debug)]
struct ChangeOn<'c, 'a> {
    change: &'c Change<'a>,
    above: usize,
}

/// What became of an item of the job.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Followed {
    /// Its last known place.
    At { path: VfsPath, was_moved: bool },
    /// A later step ended it on purpose.
    Spent,
}

/// What the recorded steps of a job did to a path after the operation with a given index, so that an
/// item missing or different there is not taken for the user's doing. Nobody asks about an operation
/// before `first`.
#[derive(Debug)]
pub(super) struct LaterChanges<'a> {
    input: &'a ExecutionInput<'a>,
    taken: Changes<'a>,
    put: Changes<'a>,
}

/// What an operation did to the files, with the index of the operation and the path below its source.
#[derive(Debug)]
struct Step<'a> {
    index: usize,
    relative: Vec<EntryName>,
    operation: &'a Operation,
    begun: Option<&'a StepIntent>,
    target: Option<&'a VfsPath>,
}

impl<'a> LaterChanges<'a> {
    pub(super) fn new(input: &'a ExecutionInput<'a>, first: usize) -> Self {
        let mut later = Self {
            input,
            taken: Changes::new(),
            put: Changes::new(),
        };
        let mut walked = HashSet::new();
        let mut partly = HashSet::new();
        let mut steps = Vec::new();
        for (step_ref, outcome) in input.recorded_steps {
            let Some((index, relative)) = step_ref.parts() else {
                continue;
            };
            if !relative.is_empty() {
                walked.insert(index);
                if *outcome == RecordedOutcome::Skipped {
                    partly.insert(index);
                }
            }
            let (begun, target) = match outcome {
                RecordedOutcome::Skipped => continue,
                RecordedOutcome::Done { target, .. } => (None, target.as_ref()),
                RecordedOutcome::Started { target, intent } => (Some(intent), Some(target)),
            };
            if index > first
                && let Some(operation) = input.plan.operations.get(index)
            {
                steps.push(Step {
                    index,
                    relative,
                    operation,
                    begun,
                    target,
                });
            }
        }
        for step in &steps {
            let is_whole = step.relative.is_empty();
            // A folder that kept a skipped item was not taken; its other items were, one by one.
            if !is_whole || !partly.contains(&step.index) {
                later.add_taken(step);
            }
            if !is_whole || !walked.contains(&step.index) {
                later.add_put(step);
            }
        }
        later
    }

    fn add_taken(&mut self, step: &Step<'a>) {
        let (top, to) = match step.operation {
            Operation::Move { from, .. } => (from, step.target),
            Operation::Rename { path, .. } => (path, step.target),
            Operation::Delete { path } => (path, None),
            _ => return,
        };
        let change = Change {
            index: step.index,
            begun: step.begun,
            to,
            is_tree: true,
        };
        let key = self.key_of(&top.descendant(&step.relative));
        self.taken.entry(key).or_default().push(change);
    }

    fn add_put(&mut self, step: &Step<'a>) {
        let is_tree = match step.operation {
            Operation::Delete { .. } => return,
            Operation::Move { .. } | Operation::Rename { .. } => true,
            _ => false,
        };
        let Some(target) = step.target else {
            return;
        };
        let change = Change {
            index: step.index,
            begun: step.begun,
            to: None,
            is_tree,
        };
        let key = self.key_of(target);
        self.put.entry(key).or_default().push(change);
    }

    /// Whether `entry` is no longer the item an operation `index` read at its path: a later step took
    /// that one away or put this one there.
    pub(super) fn replaced(&self, entry: &Entry, index: usize) -> bool {
        let taken = self.on(&self.taken, &entry.path, index);
        if taken.iter().any(|on| on.change.begun.is_none()) {
            return true;
        }
        let put = self.on(&self.put, &entry.path, index);
        put.iter().any(|on| match on.change.begun {
            None => true,
            Some(intent) => on.above == 0 && intent.has_landed(Some(entry), None),
        })
    }

    /// Where the result an operation `index` left at `path` is now. `is_there`: whether a path has an
    /// item.
    pub(super) fn follow(
        &self,
        path: &VfsPath,
        index: usize,
        mut is_there: impl FnMut(&VfsPath) -> bool,
    ) -> Followed {
        let mut path = path.clone();
        let mut after = index;
        let mut was_moved = false;
        loop {
            let taken = self.on(&self.taken, &path, after).into_iter().next();
            let put = self.on(&self.put, &path, after).into_iter().next();
            let Some(ChangeOn { change, above }) = taken else {
                return match put {
                    Some(_) => Followed::Spent,
                    None => Followed::At { path, was_moved },
                };
            };
            if put.is_some_and(|put| put.change.index < change.index) {
                return Followed::Spent;
            }
            // Begun only: while the item is still at its place, that step did not happen.
            if change.begun.is_some() && is_there(&path) {
                return Followed::At { path, was_moved };
            }
            let Some(to) = change.to else {
                return Followed::Spent;
            };
            let names = path.segments();
            let below = names.len().saturating_sub(above);
            path = to.descendant(names.get(below..).unwrap_or_default());
            after = change.index;
            was_moved = true;
        }
    }

    /// Changes of `path` itself or of a folder above it by operations after `index`, the first one
    /// first.
    fn on<'c>(
        &self,
        changes: &'c Changes<'a>,
        path: &VfsPath,
        index: usize,
    ) -> Vec<ChangeOn<'c, 'a>> {
        let mut found = Vec::new();
        if changes.is_empty() {
            return found;
        }
        let folders = std::iter::successors(Some(path.clone()), VfsPath::parent);
        for (above, folder) in folders.enumerate() {
            let here = changes.get(&self.key_of(&folder)).into_iter().flatten();
            let later =
                here.filter(|change| change.index > index && (above == 0 || change.is_tree));
            found.extend(later.map(|change| ChangeOn { change, above }));
        }
        found.sort_by_key(|on| on.change.index);
        found
    }

    fn key_of(&self, path: &VfsPath) -> String {
        path_key(path, is_case_sensitive(self.input, path))
    }
}
