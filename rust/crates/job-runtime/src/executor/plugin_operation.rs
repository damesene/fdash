//! A step whose work a plugin does, and the outputs it may write.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_application::ports::{BlockingVfs, CancelSignal};
use fdash_domain::{
    DomainError, DomainErrorCode, Entry, EntryKind, EntryName, IntendedStep, OutputKind,
    PluginOperation, StepIntent, StepRef, VfsPath,
};

use super::conflict_resolver::{Decision, Destination, Taking};
use super::earlier_attempts::Ended;
use super::execution_state::{ExecutionState, SkipReason, StepPaths, error_at, provider_of};
use super::plugin_output::{NewOutput, begin_output};
use super::simple_operations::new_file;
use super::types::{ExecutionInput, InputTotals, OperationIo, OutputSink};

/// A plugin operation step (brief 8.1, ADR-0003): the plugin's code runs in a sandbox of the
/// worker and writes only its declared outputs, each file through a partial file next to its target
/// that is renamed into place when the plugin's stream ends, with the plan's conflict policy. A
/// directory output is created when missing. Each output file is a step of its own, so a resumed
/// job skips the files it already wrote; when the operation fails, the folders it created and left
/// empty are removed again, like the partial files of core steps.
pub(super) fn run_plugin_operation(
    state: &mut ExecutionState<'_>,
    index: usize,
    operation: &PluginOperation,
) -> Result<(), DomainError> {
    let runner = state.input.plugins.ok_or_else(no_plugins)?;
    let kind = runner.output_kind(&operation.plugin_id, &operation.operation_id);
    let kind = kind.ok_or_else(|| {
        let id = &operation.operation_id;
        let message = format!("The plugin does not declare the operation '{id}'");
        DomainError::new(DomainErrorCode::PluginError, message).with_details([
            ("pluginId", operation.plugin_id.as_str().into()),
            ("reason", "unknownOperation".into()),
        ])
    })?;
    let step_ref = StepRef::new(index, &[]);
    let started = state.start_step(index, &step_ref, operation.inputs.first(), None);
    let scope = OutputScope {
        input: state.input,
        index,
        operation,
        kind,
        shared: Mutex::new(Shared {
            state: &mut *state,
            folders: HashMap::new(),
            created: Vec::new(),
            has_totals: false,
        }),
    };
    let ran = scope.prepare().and_then(|()| runner.run(operation, &scope));
    if ran.is_err() {
        scope.remove_created_folders();
    }
    drop(scope);
    let paths = StepPaths {
        target: operation.declared_outputs.first(),
        ..StepPaths::default()
    };
    match ran {
        Ok(()) => state.finish_step(&started, paths, 0),
        Err(error) => {
            state.fail_step(&started, paths, &error);
            return Err(error);
        }
    }
    Ok(())
}

pub(super) fn no_plugins() -> DomainError {
    let message = "This worker cannot run plugin operations";
    DomainError::new(DomainErrorCode::Unsupported, message)
}

/// The declared outputs of one running operation: the only places its plugin may write. The plugin's
/// threads use it at once; the bytes of its files pass without the lock.
#[derive(Debug)]
pub(super) struct OutputScope<'s, 'a> {
    pub(super) input: &'a ExecutionInput<'a>,
    index: usize,
    pub(super) operation: &'s PluginOperation,
    kind: OutputKind,
    shared: Mutex<Shared<'s, 'a>>,
}

/// What the threads of the plugin take turns with.
#[derive(Debug)]
pub(super) struct Shared<'s, 'a> {
    pub(super) state: &'s mut ExecutionState<'a>,
    /// Where each folder the plugin named is (checked or created), `None` for one the user skips.
    folders: HashMap<VfsPath, Option<VfsPath>>,
    /// Folders this operation created, in creation order.
    created: Vec<VfsPath>,
    has_totals: bool,
}

impl<'s, 'a> OutputScope<'s, 'a> {
    pub(super) fn lock(&self) -> MutexGuard<'_, Shared<'s, 'a>> {
        self.shared.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A directory output is created when missing.
    fn prepare(&self) -> Result<(), DomainError> {
        if self.kind == OutputKind::Directory {
            for output in &self.operation.declared_outputs {
                self.ensure_folder(&mut self.lock(), output)?;
            }
        }
        Ok(())
    }

    /// Folders created by the operation that are still empty, deepest first.
    fn remove_created_folders(&self) {
        for folder in self.lock().created.iter().rev() {
            if let Ok(provider) = provider_of(self.input, folder) {
                // One that is not empty stays.
                let _removed = provider.remove(folder, false);
            }
        }
    }

    /// The step ref segments of a path the plugin writes: below a directory output its relative
    /// segments, a file output its name. Anything else is outside the declared outputs.
    fn scope_of(&self, path: &VfsPath, is_folder: bool) -> Result<Vec<EntryName>, DomainError> {
        for output in &self.operation.declared_outputs {
            match self.kind {
                OutputKind::File => {
                    if let Some(name) = output.name()
                        && !is_folder
                        && output == path
                    {
                        return Ok(vec![name.clone()]);
                    }
                }
                OutputKind::Directory => {
                    if let Some(relative) = output.relative_segments(path)
                        && (is_folder || !relative.is_empty())
                    {
                        return Ok(relative.to_vec());
                    }
                }
            }
        }
        Err(outside_outputs(path))
    }

    /// Creates `folder` and its missing parents up to (and including) its output, and answers where it
    /// is: a name the target cannot store is asked about, a file in its way is a conflict as for a copied
    /// folder, and what is below follows the decision. `None` when it or a folder above it is skipped.
    fn ensure_folder(
        &self,
        shared: &mut Shared<'_, '_>,
        folder: &VfsPath,
    ) -> Result<Option<VfsPath>, DomainError> {
        if let Some(known) = shared.folders.get(folder) {
            return Ok(known.clone());
        }
        let place = if self.operation.declared_outputs.contains(folder) {
            // The scan checked its name.
            make_output(shared, folder)?;
            Some(folder.clone())
        } else {
            self.make_folder(shared, folder)?
        };
        shared.folders.insert(folder.clone(), place.clone());
        Ok(place)
    }

    /// Makes a folder below an output. What was decided about its name, or about a file in its way, is
    /// recorded as a step of the folder, so a resumed job does not ask again.
    fn make_folder(
        &self,
        shared: &mut Shared<'_, '_>,
        folder: &VfsPath,
    ) -> Result<Option<VfsPath>, DomainError> {
        let (Some(parent), Some(name)) = (folder.parent(), folder.name()) else {
            return Err(outside_outputs(folder));
        };
        let Some(parent) = self.ensure_folder(shared, &parent)? else {
            return Ok(None);
        };
        let state = &mut *shared.state;
        let step_ref = StepRef::new(self.index, &self.scope_of(folder, true)?);
        if state.ended_before(&step_ref) == Some(Ended::Skipped) {
            state.items_skipped += 1;
            return Ok(None);
        }
        let asked = parent.child(name);
        let begun = state.begun_before(&step_ref);
        let recorded = begun.and_then(|begun| begun.target.name());
        let recorded = recorded.map(|name| parent.child(name));
        let target = match &recorded {
            Some(recorded) => Some(recorded.clone()),
            None => state.target_name(folder, &asked)?,
        };
        let now = self.input.clock.now();
        let folder_at = |path: &VfsPath| Entry {
            kind: EntryKind::Directory,
            ..new_file(path, None, now)
        };
        let decision = match &target {
            Some(target) => state.decide(&folder_at(target), target, Taking::Content)?,
            None => Decision::Skip(SkipReason::Chosen),
        };
        let Destination { to, existing, .. } = match decision {
            Decision::Write(destination) => *destination,
            Decision::Skip(reason) => {
                let started = state.start_step(self.index, &step_ref, Some(folder), None);
                state.skip_step(&started, StepPaths::only_target(&asked), reason);
                return Ok(None);
            }
        };
        if to != asked && recorded.as_ref() != Some(&to) {
            state.intend(&[IntendedStep {
                operation_index: self.index,
                step_ref,
                source: folder.clone(),
                target: to.clone(),
                intent: StepIntent::new(&folder_at(&to), None, now),
            }])?;
        }
        if existing.is_none() {
            create(shared, &to)?;
        }
        Ok(Some(to))
    }
}

/// A directory output, which the plan names: a file in its way is no question.
fn make_output(shared: &mut Shared<'_, '_>, output: &VfsPath) -> Result<(), DomainError> {
    match shared.state.stat(output) {
        Ok(existing) if existing.kind != EntryKind::Directory => {
            let message = "A file is in the way of a folder";
            Err(error_at(DomainErrorCode::AlreadyExists, message, output))
        }
        Ok(_) => Ok(()),
        Err(error) if error.code == DomainErrorCode::NotFound => create(shared, output),
        Err(error) => Err(error),
    }
}

fn create(shared: &mut Shared<'_, '_>, folder: &VfsPath) -> Result<(), DomainError> {
    shared.state.provider(folder)?.mkdir(folder, None)?;
    shared.created.push(folder.clone());
    Ok(())
}

impl OperationIo for OutputScope<'_, '_> {
    fn signal(&self) -> &CancelSignal {
        self.input.signal
    }

    fn input(&self, path: &VfsPath) -> Result<Arc<dyn BlockingVfs>, DomainError> {
        let mut inputs = self.operation.inputs.iter();
        if !inputs.any(|input| input.contains(path)) {
            let message = "The operation may read only its inputs";
            return Err(error_at(DomainErrorCode::PermissionDenied, message, path));
        }
        provider_of(self.input, path)
    }

    fn mkdir(&self, path: &VfsPath) -> Result<(), DomainError> {
        self.scope_of(path, true)?;
        self.ensure_folder(&mut self.lock(), path)?;
        Ok(())
    }

    fn begin(
        &self,
        path: &VfsPath,
        mtime_ms: Option<i64>,
    ) -> Result<Option<Box<dyn OutputSink + '_>>, DomainError> {
        let relative = self.scope_of(path, false)?;
        let output = NewOutput {
            index: self.index,
            step_ref: StepRef::new(self.index, &relative),
            path: path.clone(),
            to: path.clone(),
            mtime_ms: mtime_ms.unwrap_or_else(|| self.input.clock.now()),
        };
        let sink = begin_output(self, output, |shared| {
            let folder = path.parent().zip(path.name());
            match folder.filter(|_| self.kind == OutputKind::Directory) {
                Some((folder, name)) => {
                    let folder = self.ensure_folder(shared, &folder)?;
                    Ok(folder.map(|folder| folder.child(name)))
                }
                None => Ok(Some(path.clone())),
            }
        })?;
        Ok(sink.map(|sink| -> Box<dyn OutputSink + '_> { Box::new(sink) }))
    }

    fn progress(&self, totals: InputTotals) {
        if totals == InputTotals::default() {
            return;
        }
        let mut shared = self.lock();
        if !shared.has_totals {
            shared.has_totals = true;
            let (items, bytes) = (totals.items.unwrap_or(0), totals.bytes.unwrap_or(0));
            shared.state.progress.add_totals(items, bytes);
        }
    }
}

pub(super) fn outside_outputs(path: &VfsPath) -> DomainError {
    let message = "The operation may write only its declared outputs";
    error_at(DomainErrorCode::PermissionDenied, message, path)
}
