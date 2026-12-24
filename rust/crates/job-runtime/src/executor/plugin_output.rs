//! Counterpart of an output file in `packages/job-runtime/src/executor/plugin-operation.ts`.

use fdash_application::ports::{ByteReader, RenameOptions, WriteOptions};
use fdash_domain::{DomainError, Entry, IntendedStep, StepIntent, StepRef, VfsPath};

use super::byte_readers::Counted;
use super::conflict_resolver::{Destination, Taking};
use super::earlier_attempts::Ended;
use super::execution_state::{ExecutionState, StartedStep, StepPaths, provider_of};
use super::plugin_operation::{OutputScope, Shared, outside_outputs};
use super::simple_operations::new_file;
use super::temporary_file::remove_temporary;
use super::types::OutputSink;

/// An output file the plugin asks for.
#[derive(Debug)]
pub(super) struct NewOutput<'p> {
    pub(super) index: usize,
    pub(super) step_ref: StepRef,
    pub(super) path: &'p VfsPath,
    pub(super) mtime_ms: Option<i64>,
}

/// An output file about to be written.
#[derive(Debug)]
pub(super) struct PluginOutput<'o, 's, 'a> {
    scope: &'o OutputScope<'s, 'a>,
    index: usize,
    step_ref: StepRef,
    started: StartedStep,
    /// The file as it will be, without its size.
    file: Entry,
    destination: Destination,
}

/// Decides about an output file; `None` when it is skipped or an earlier attempt wrote it.
/// `make_folder` makes the folder it goes into.
pub(super) fn begin_output<'o, 's, 'a>(
    scope: &'o OutputScope<'s, 'a>,
    output: &NewOutput<'_>,
    make_folder: impl FnOnce(&mut Shared<'s, 'a>) -> Result<(), DomainError>,
) -> Result<Option<PluginOutput<'o, 's, 'a>>, DomainError> {
    let mut shared = scope.lock();
    let path = output.path;
    if let Some(ended) = written_before(shared.state, &output.step_ref) {
        shared.state.items_skipped += u64::from(ended == Ended::Skipped);
        shared.state.progress.add_items(1);
        return Ok(None);
    }
    make_folder(&mut shared)?;
    let state = &mut *shared.state;
    // A file name the target cannot store is asked about before its bytes come (G45).
    let Some(target) = state.target_name(path, path)? else {
        skip(state, output, path);
        return Ok(None);
    };
    // The time is set on the file too, so a resumed job recognises it.
    let now = || state.input.clock.now();
    let file = new_file(&target, None, output.mtime_ms.unwrap_or_else(now));
    let Some(destination) = state.destination(&file, &target, Taking::Content)? else {
        skip(state, output, &target);
        return Ok(None);
    };
    let to = Some(&destination.to);
    let started = state.start_step(output.index, &output.step_ref, Some(path), to);
    Ok(Some(PluginOutput {
        scope,
        index: output.index,
        step_ref: output.step_ref.clone(),
        started,
        file,
        destination,
    }))
}

/// Whether an earlier attempt skipped the output or wrote it, also when it could not report that any
/// more; `None` when neither.
fn written_before(state: &ExecutionState<'_>, step_ref: &StepRef) -> Option<Ended> {
    if let Some(begun) = state.begun_before(step_ref) {
        let written = state.stat(begun.target).ok()?;
        let has_landed = begun.intent.has_landed(Some(&written), None);
        return has_landed.then_some(Ended::Done);
    }
    state.ended_before(step_ref)
}

fn skip(state: &mut ExecutionState<'_>, output: &NewOutput<'_>, target: &VfsPath) {
    let started = state.start_step(output.index, &output.step_ref, Some(output.path), None);
    let paths = StepPaths {
        source: None,
        target: Some(target),
    };
    state.skip_step(&started, paths);
    state.progress.add_items(1);
}

impl PluginOutput<'_, '_, '_> {
    /// Writes the bytes to the partial file and answers how many there were.
    fn write_partial(
        &self,
        partial: &VfsPath,
        data: &mut dyn ByteReader,
    ) -> Result<u64, DomainError> {
        let signal = self.scope.input.signal;
        let provider = provider_of(self.scope.input, partial)?;
        remove_temporary(&*provider, partial);
        let mut written: u64 = 0;
        let mut data = Counted::new(data, signal, |bytes| {
            written = written.saturating_add(bytes);
            self.scope.lock().state.progress.add_bytes(bytes);
        });
        let options = WriteOptions {
            signal: Some(signal.clone()),
            mtime_ms: Some(self.file.mtime_ms),
            ..WriteOptions::default()
        };
        provider.write(partial, &mut data, &options)?;
        Ok(written)
    }

    /// Answers the size of the file.
    fn write_and_place(&mut self, data: &mut dyn ByteReader) -> Result<u64, DomainError> {
        let to = &self.destination.to;
        let partial = self.started.partial.as_ref();
        let partial = partial.ok_or_else(|| outside_outputs(to))?;
        let placed = self.write_partial(partial, data).and_then(|bytes| {
            // Recorded only now, when the size is known: nothing is at the target before the rename.
            self.file.size = Some(bytes);
            let step = IntendedStep {
                operation_index: self.index,
                step_ref: self.step_ref.clone(),
                source: self.file.path.clone(),
                target: to.clone(),
                intent: StepIntent::new(&self.file, self.destination.existing.as_ref()),
            };
            self.scope.lock().state.intend(&[step])?;
            let options = RenameOptions {
                overwrite: self.destination.overwrite,
                confine_to: None,
            };
            provider_of(self.scope.input, to)?.rename(partial, to, &options)?;
            Ok(bytes)
        });
        if placed.is_err()
            && let Ok(provider) = provider_of(self.scope.input, partial)
        {
            remove_temporary(&*provider, partial);
        }
        placed
    }
}

impl OutputSink for PluginOutput<'_, '_, '_> {
    fn write(mut self: Box<Self>, data: &mut dyn ByteReader) -> Result<(), DomainError> {
        let written = self.write_and_place(data);
        let mut shared = self.scope.lock();
        let paths = StepPaths {
            source: None,
            target: Some(&self.destination.to),
        };
        match written {
            Ok(bytes) => shared.state.finish_step(&self.started, paths, bytes),
            Err(error) => {
                shared.state.fail_step(&self.started, paths, &error);
                return Err(error);
            }
        }
        Ok(())
    }
}
