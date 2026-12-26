//! Checks that what earlier attempts recorded as done is still there, before a continued job relies on it.

use std::collections::{HashMap, HashSet};
use std::slice;

use fdash_domain::{
    DomainError, Entry, EntryKind, EntryName, Operation, PluginOperation, Proof, RecordedOutcome,
    StepIntent, StepRef, VfsPath, looks_copied,
};

use super::execution_state::ExecutionState;
use super::found_items::{Found, FoundItems, entries_of};
use super::later_changes::LaterChanges;

mod results;

use results::ResultNow;

/// Checks what earlier attempts recorded as done before a continued job relies on it: between two
/// attempts the user may have removed, moved or edited what the first one made. Runs once, before the
/// scan, and only in a continued job.
///
/// - A copy, an output of a plugin, a folder or a written file that is gone is made again
///   (`ExecutionState::repeat`), as long as its source is there and no later step of the job took it.
/// - One that is gone and cannot be made again is reported. Its source may then be the only one left,
///   so it is kept (`KeptSources`), also where a later step moved it.
/// - A copy or an output that is there but is not what the job made is left alone, and its source kept.
/// - A move or a rename leaves no source to do it again from, a delete no result, and an edit has
///   replaced what it was made from.
pub(super) fn check_done_steps(state: &mut ExecutionState<'_>) -> Result<(), DomainError> {
    DoneSteps::new(state).check()
}

/// Whether the result of the operation can be looked for and made again.
fn leaves_result(operation: &Operation) -> bool {
    matches!(
        operation,
        Operation::Copy { .. }
            | Operation::Mkdir { .. }
            | Operation::WriteFile { .. }
            | Operation::Plugin(_)
    )
}

#[derive(Debug)]
struct DoneSteps<'s, 'a> {
    state: &'s mut ExecutionState<'a>,
    found: FoundItems,
    later: LaterChanges<'a>,
    /// Refs recorded as done, by operation.
    done: HashMap<usize, Vec<&'a StepRef>>,
    /// How many items each operation skipped.
    skipped: HashMap<usize, u64>,
    /// Steps of the operation being checked whose source is still in its place.
    seen: HashSet<StepRef>,
    /// Operations a missing result was reported of: once each, not for every file.
    reported: HashSet<usize>,
    /// Finished copies by their target, built when it is first asked for.
    makers: Option<HashMap<&'a VfsPath, Vec<(usize, &'a StepRef)>>>,
}

impl<'s, 'a> DoneSteps<'s, 'a> {
    fn new(state: &'s mut ExecutionState<'a>) -> Self {
        let input = state.input;
        let mut done: HashMap<usize, Vec<&StepRef>> = HashMap::new();
        let mut skipped: HashMap<usize, u64> = HashMap::new();
        for (step_ref, outcome) in input.recorded_steps {
            let Some((index, _)) = step_ref.parts() else {
                continue;
            };
            match outcome {
                RecordedOutcome::Skipped => *skipped.entry(index).or_default() += 1,
                RecordedOutcome::Done { .. } => done.entry(index).or_default().push(step_ref),
                RecordedOutcome::Started { .. } => {}
            }
        }
        for refs in done.values_mut() {
            refs.sort_unstable();
        }
        let mut operations = input.plan.operations.iter().enumerate();
        let first = operations
            .position(|(index, operation)| leaves_result(operation) && done.contains_key(&index));
        Self {
            state,
            found: FoundItems::default(),
            later: LaterChanges::new(input, first.unwrap_or(usize::MAX)),
            done,
            skipped,
            seen: HashSet::new(),
            reported: HashSet::new(),
            makers: None,
        }
    }

    fn check(mut self) -> Result<(), DomainError> {
        for (index, operation) in self.state.input.plan.operations.iter().enumerate() {
            let Some(refs) = self.done.get(&index).cloned() else {
                continue;
            };
            self.state.check_cancelled()?;
            match operation {
                Operation::Copy { from, to } => {
                    self.check_copy(index, from, to)?;
                    for step_ref in refs {
                        if !self.seen.contains(step_ref) {
                            self.check_without_source(index, step_ref);
                        }
                    }
                    self.seen.clear();
                }
                Operation::Plugin(operation) => self.check_outputs(index, operation, &refs),
                Operation::Mkdir { path } | Operation::WriteFile { path, .. } => {
                    if self
                        .result(path, index)
                        .is_some_and(|made| made.can_be_repeated())
                    {
                        for step_ref in refs {
                            self.state.repeat(step_ref);
                        }
                    }
                }
                Operation::Move { .. }
                | Operation::Rename { .. }
                | Operation::Delete { .. }
                | Operation::EditFile(_) => {}
            }
            // Not walked again, so what stayed in it is counted here.
            if self.is_done(&StepRef::new(index, &[])) {
                self.state.items_skipped += self.skipped.get(&index).copied().unwrap_or(0);
            }
        }
        Ok(())
    }

    fn is_done(&self, step_ref: &StepRef) -> bool {
        self.state
            .recorded(step_ref)
            .is_some_and(RecordedOutcome::is_done)
    }

    fn is_skipped(&self, step_ref: &StepRef) -> bool {
        self.state.recorded(step_ref) == Some(&RecordedOutcome::Skipped)
    }

    /// Where the step put its item, or was about to.
    fn target_of(&self, step_ref: &StepRef) -> Option<&'a VfsPath> {
        match self.state.recorded(step_ref)? {
            RecordedOutcome::Done { target, .. } => target.as_ref(),
            RecordedOutcome::Started { target, .. } => Some(target),
            RecordedOutcome::Skipped => None,
        }
    }

    fn done_target(&self, step_ref: &StepRef) -> Option<&'a VfsPath> {
        self.target_of(step_ref).filter(|_| self.is_done(step_ref))
    }

    fn check_copy(
        &mut self,
        index: usize,
        from: &VfsPath,
        to: &VfsPath,
    ) -> Result<(), DomainError> {
        let step_ref = StepRef::new(index, &[]);
        let source = match self.found.entry(self.state, from) {
            Found::Missing => return Ok(()),
            Found::Unknown => {
                self.keep(index, &step_ref);
                self.seen.insert(step_ref);
                return Ok(());
            }
            Found::Item(source) => source,
        };
        if source.kind != EntryKind::Directory {
            self.check_item(index, &step_ref, &source);
            return Ok(());
        }
        if self.later.replaced(&source, index) {
            return Ok(());
        }
        let target = self.target_of(&step_ref).unwrap_or(to);
        // Walked again, it goes past what is there.
        if !self.check_folder(index, from, target, &[])? {
            self.state.repeat(&step_ref);
        }
        self.seen.insert(step_ref);
        Ok(())
    }

    /// Checks the copies of a folder's contents; whether all of them are made.
    fn check_folder(
        &mut self,
        index: usize,
        from: &VfsPath,
        to: &VfsPath,
        relative: &[EntryName],
    ) -> Result<bool, DomainError> {
        self.state.check_cancelled()?;
        let children = entries_of(self.state, from)?;
        if children.is_empty() {
            let made = self.result(to, index);
            return Ok(made.is_none_or(|made| made.found != Found::Missing));
        }
        let mut is_complete = true;
        for child in children {
            let Some(name) = child.path.name() else {
                continue;
            };
            if self.state.markers.is_marker(&child.path) {
                continue;
            }
            let below = [relative, slice::from_ref(name)].concat();
            let step_ref = StepRef::new(index, &below);
            if child.kind != EntryKind::Directory {
                is_complete &= self.check_item(index, &step_ref, &child);
                continue;
            }
            if self.is_skipped(&step_ref) || self.later.replaced(&child, index) {
                continue;
            }
            let recorded = self.target_of(&step_ref).cloned();
            let target = recorded.unwrap_or_else(|| to.child(name));
            is_complete &= self.check_folder(index, &child.path, &target, &below)?;
            self.seen.insert(step_ref);
        }
        Ok(is_complete)
    }

    /// Checks the copy of a file or link; false when it has to be made (again).
    fn check_item(&mut self, index: usize, step_ref: &StepRef, source: &Entry) -> bool {
        if self.is_skipped(step_ref) || self.later.replaced(source, index) {
            return true;
        }
        self.seen.insert(step_ref.clone());
        if !self.is_done(step_ref) {
            return false;
        }
        let Some(target) = self.done_target(step_ref) else {
            return true;
        };
        let Some(copy) = self.result(target, index) else {
            return true;
        };
        if copy.can_be_repeated() {
            self.state.repeat(step_ref);
            return false;
        }
        match copy.found {
            Found::Missing => self.report_gone(index, step_ref, target),
            Found::Item(copy) if looks_copied(source, &copy) => {}
            Found::Item(_) | Found::Unknown => self.keep(index, step_ref),
        }
        true
    }

    /// Checks a copy whose source is no longer where it was read, so it could not be made again.
    fn check_without_source(&mut self, index: usize, step_ref: &StepRef) {
        let Some(target) = self.done_target(step_ref) else {
            return;
        };
        let Some(ResultNow { found: copy, .. }) = self.result(target, index) else {
            return;
        };
        let copy = match copy {
            Found::Missing => return self.report_gone(index, step_ref, target),
            Found::Item(copy) if copy.kind == EntryKind::Directory => return,
            Found::Item(copy) => Some(copy),
            Found::Unknown => None,
        };
        for path in self.sources_now(index, step_ref) {
            let source = self.found.entry(self.state, &path);
            let is_copied = match (source, &copy) {
                (Found::Item(source), Some(copy)) => looks_copied(&source, copy),
                _ => false,
            };
            if !is_copied {
                self.state.kept.keep_item(&path);
            }
        }
    }

    fn check_outputs(&mut self, index: usize, operation: &PluginOperation, refs: &[&StepRef]) {
        for step_ref in refs {
            if step_ref.is_whole_operation() {
                continue;
            }
            let Some(target) = self.done_target(step_ref) else {
                continue;
            };
            let Some(output) = self.result(target, index) else {
                continue;
            };
            if output.can_be_repeated() && self.has_inputs(index, operation) {
                self.state.repeat(step_ref);
                self.state.repeat(&StepRef::new(index, &[]));
                continue;
            }
            match output.found {
                Found::Missing => self.report_gone(index, step_ref, target),
                Found::Item(output) if self.is_written(step_ref, &output) => {}
                Found::Item(_) | Found::Unknown => self.keep(index, step_ref),
            }
        }
    }

    /// Whether `output` looks like what the step wrote, as far as that was recorded.
    fn is_written(&self, step_ref: &StepRef, output: &Entry) -> bool {
        let Some(RecordedOutcome::Done { intent, .. }) = self.state.recorded(step_ref) else {
            return false;
        };
        intent.as_ref().is_none_or(|intent| {
            let written = StepIntent {
                source: intent.source.clone(),
                replaced: false,
                lookalike: false,
                emptied: false,
                copied: false,
                proof: Proof::Strong,
                edit: None,
            };
            written.has_landed(Some(output), None)
        })
    }

    /// Whether the plugin could read everything again that it read before.
    fn has_inputs(&mut self, index: usize, operation: &PluginOperation) -> bool {
        let Self {
            state,
            found,
            later,
            ..
        } = self;
        let mut inputs = operation.inputs.iter();
        inputs.all(|input| match found.entry(state, input) {
            Found::Item(input) => !later.replaced(&input, index),
            Found::Missing | Found::Unknown => false,
        })
    }
}
