//! Counterpart of `packages/job-runtime/src/executor/plugin-operation.ts`.

use std::collections::HashSet;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_application::ports::{BlockingVfs, CancelSignal};
use fdash_domain::{
    DomainError, DomainErrorCode, EntryKind, EntryName, OutputKind, PluginOperation, StepRef,
    VfsPath,
};

use super::execution_state::{ExecutionState, StepPaths, error_at, provider_of};
use super::plugin_output::{NewOutput, begin_output};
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
            folders: HashSet::new(),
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
        source: None,
        target: operation.declared_outputs.first(),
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
    /// Folders that exist (checked or created).
    folders: HashSet<VfsPath>,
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

    /// Creates `folder` and its missing parents up to (and including) its output.
    fn ensure_folder(
        &self,
        shared: &mut Shared<'_, '_>,
        folder: &VfsPath,
    ) -> Result<(), DomainError> {
        if shared.folders.contains(folder) {
            return Ok(());
        }
        let is_output = self.operation.declared_outputs.contains(folder);
        if !is_output && let Some(parent) = folder.parent() {
            self.ensure_folder(shared, &parent)?;
        }
        match shared.state.stat(folder) {
            Ok(existing) if existing.kind != EntryKind::Directory => {
                let message = "A file is in the way of a folder";
                return Err(error_at(DomainErrorCode::AlreadyExists, message, folder));
            }
            Ok(_) => {}
            Err(error) if error.code == DomainErrorCode::NotFound => {
                // A folder the target cannot store fails before anything is written into it (G45).
                shared.state.check_name(folder)?;
                shared.state.provider(folder)?.mkdir(folder, None)?;
                shared.created.push(folder.clone());
            }
            Err(error) => return Err(error),
        }
        shared.folders.insert(folder.clone());
        Ok(())
    }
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
        self.ensure_folder(&mut self.lock(), path)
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
            mtime_ms: mtime_ms.unwrap_or_else(|| self.input.clock.now()),
        };
        let sink = begin_output(self, output, |shared| {
            let folder = path.parent();
            match folder.filter(|_| self.kind == OutputKind::Directory) {
                Some(folder) => self.ensure_folder(shared, &folder),
                None => Ok(()),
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
