//! Writes one output file of a plugin operation.

use fdash_application::ports::{ByteReader, RenameOptions, WriteOptions};
use fdash_domain::{DomainError, Entry, IntendedStep, StepIntent, StepRef, VfsPath};

use super::byte_readers::Counted;
use super::conflict_resolver::{Decision, Destination, Taking};
use super::earlier_attempts::Ended;
use super::execution_state::{ExecutionState, SkipReason, StartedStep, StepPaths, provider_of};
use super::plugin_operation::{OutputScope, Shared, outside_outputs};
use super::same_contents::{Comparison, compare_contents};
use super::simple_operations::new_file;
use super::temporary_file::remove_temporary;
use super::types::OutputSink;

/// An output file the plugin asks for: a step of its own.
#[derive(Debug, Clone)]
pub(super) struct NewOutput {
    pub(super) index: usize,
    pub(super) step_ref: StepRef,
    /// The path the plugin named.
    pub(super) path: VfsPath,
    /// That path in the folder as it was made: one above it may have got another name.
    pub(super) to: VfsPath,
    /// Set on the file and recorded, so a resumed job recognises it.
    pub(super) mtime_ms: i64,
}

/// Where the file goes and what it replaces there.
#[derive(Debug, Clone)]
struct Place {
    /// The file as it will be, without its size.
    file: Entry,
    destination: Destination,
}

#[derive(Debug)]
enum Placement {
    Into(Box<Place>),
    Skip(SkipReason),
}

/// What the written file is for.
#[derive(Debug, Clone)]
enum Aim {
    Place(Box<Place>),
    /// An earlier attempt was about to put the output in place and could not report that: this item
    /// stands there and looks like it. When it holds what the plugin writes again, the step is done;
    /// otherwise it is an existing item for the policy.
    Claimed(Entry),
}

/// How the writing of a file ended.
#[derive(Debug)]
enum Written {
    /// It is at the path.
    At(VfsPath),
    Skipped(SkipReason),
}

/// An output file about to be written through a partial file next to its target, with the plan's
/// conflict policy.
#[derive(Debug)]
pub(super) struct PluginOutput<'o, 's, 'a> {
    scope: &'o OutputScope<'s, 'a>,
    output: NewOutput,
    started: StartedStep,
    aim: Aim,
}

/// Decides about an output file before any byte comes; `None` when the plugin need not write it.
/// `make_folder` makes the folder it goes into and answers its path there, `None` when that folder is
/// skipped: then the file is no step of its own, as in a copy.
pub(super) fn begin_output<'o, 's, 'a>(
    scope: &'o OutputScope<'s, 'a>,
    mut output: NewOutput,
    make_folder: impl FnOnce(&mut Shared<'s, 'a>) -> Result<Option<VfsPath>, DomainError>,
) -> Result<Option<PluginOutput<'o, 's, 'a>>, DomainError> {
    let mut shared = scope.lock();
    if let Some(ended) = shared.state.ended_before(&output.step_ref) {
        shared.state.items_skipped += u64::from(ended == Ended::Skipped);
        shared.state.progress.add_items(1);
        return Ok(None);
    }
    let Some(to) = make_folder(&mut shared)? else {
        shared.state.progress.add_items(1);
        return Ok(None);
    };
    output.to = to;
    let state = &mut *shared.state;
    let aim = match claimed(state, &output.step_ref) {
        Some(claimed) => Aim::Claimed(claimed),
        None => match place(state, &output)? {
            Placement::Into(place) => Aim::Place(place),
            Placement::Skip(reason) => {
                let started = start(state, &output, None);
                skip(state, &started, &output.to, reason);
                return Ok(None);
            }
        },
    };
    let started = start(state, &output, Some(aim.target()));
    Ok(Some(PluginOutput {
        scope,
        output,
        started,
        aim,
    }))
}

impl Aim {
    fn target(&self) -> &VfsPath {
        match self {
            Self::Place(place) => &place.destination.to,
            Self::Claimed(claimed) => &claimed.path,
        }
    }
}

fn claimed(state: &ExecutionState<'_>, step_ref: &StepRef) -> Option<Entry> {
    let begun = state.begun_before(step_ref)?;
    let found = state.stat(begun.target).ok()?;
    begun.intent.has_landed(Some(&found), None).then_some(found)
}

/// The name the target can store (G45) and what happens to an item that has it.
fn place(state: &mut ExecutionState<'_>, output: &NewOutput) -> Result<Placement, DomainError> {
    let Some(target) = state.target_name(&output.path, &output.to)? else {
        return Ok(Placement::Skip(SkipReason::Chosen));
    };
    let file = new_file(&target, None, output.mtime_ms);
    let decision = state.decide(&file, &target, Taking::Content)?;
    Ok(match decision {
        Decision::Write(destination) => Placement::Into(Box::new(Place {
            file,
            destination: *destination,
        })),
        Decision::Skip(reason) => Placement::Skip(reason),
    })
}

fn start(
    state: &mut ExecutionState<'_>,
    output: &NewOutput,
    writes_to: Option<&VfsPath>,
) -> StartedStep {
    state.start_step(
        output.index,
        &output.step_ref,
        Some(&output.path),
        writes_to,
    )
}

fn skip(state: &mut ExecutionState<'_>, started: &StartedStep, path: &VfsPath, reason: SkipReason) {
    state.skip_step(started, StepPaths::only_target(path), reason);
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
            mtime_ms: Some(self.output.mtime_ms),
            ..WriteOptions::default()
        };
        provider.write(partial, &mut data, &options)?;
        Ok(written)
    }

    /// Where the written file goes now that its content is known; `None` when it is there already.
    fn placement(&self, partial: &VfsPath, size: u64) -> Result<Option<Placement>, DomainError> {
        let claimed = match &self.aim {
            Aim::Place(place) => return Ok(Some(Placement::Into(place.clone()))),
            Aim::Claimed(claimed) => claimed,
        };
        let written = new_file(partial, Some(size), self.output.mtime_ms);
        if compare_contents(self.scope.input, &written, claimed)? == Comparison::Same {
            return Ok(None);
        }
        place(self.scope.lock().state, &self.output).map(Some)
    }

    fn put_in_place(
        &self,
        partial: &VfsPath,
        size: u64,
        place: Place,
    ) -> Result<VfsPath, DomainError> {
        let Place { file, destination } = place;
        let size = Some(size);
        // Recorded only now, when the size is known: nothing is at the target before the rename.
        let step = IntendedStep {
            operation_index: self.output.index,
            step_ref: self.output.step_ref.clone(),
            source: file.path.clone(),
            target: destination.to.clone(),
            intent: StepIntent::new(
                &Entry { size, ..file },
                destination.existing.as_ref(),
                self.scope.input.clock.now(),
            ),
        };
        self.scope.lock().state.intend(&[step])?;
        let options = RenameOptions {
            overwrite: destination.overwrite,
            confine_to: None,
        };
        let to = destination.to;
        provider_of(self.scope.input, &to)?.rename(partial, &to, &options)?;
        Ok(to)
    }

    /// Answers the size of the file and what became of it.
    fn write_and_place(&self, data: &mut dyn ByteReader) -> Result<(u64, Written), DomainError> {
        let target = self.aim.target();
        let partial = self.started.partial.as_ref();
        let partial = partial.ok_or_else(|| outside_outputs(target))?;
        let written = self.write_partial(partial, data).and_then(|size| {
            let written = match self.placement(partial, size)? {
                None => Written::At(target.clone()),
                Some(Placement::Skip(reason)) => Written::Skipped(reason),
                Some(Placement::Into(place)) => {
                    let to = self.put_in_place(partial, size, *place)?;
                    return Ok((size, Written::At(to), true));
                }
            };
            Ok((size, written, false))
        });
        let is_in_place = matches!(written, Ok((.., true)));
        if !is_in_place && let Ok(provider) = provider_of(self.scope.input, partial) {
            remove_temporary(&*provider, partial);
        }
        written.map(|(size, written, _)| (size, written))
    }
}

impl OutputSink for PluginOutput<'_, '_, '_> {
    fn write(self: Box<Self>, data: &mut dyn ByteReader) -> Result<(), DomainError> {
        let written = self.write_and_place(data);
        let mut shared = self.scope.lock();
        let state = &mut *shared.state;
        match written {
            Ok((size, Written::At(to))) => {
                state.finish_step(&self.started, StepPaths::only_target(&to), size);
            }
            Ok((_, Written::Skipped(reason))) => {
                skip(state, &self.started, &self.output.to, reason);
            }
            Err(error) => {
                let paths = StepPaths::only_target(self.aim.target());
                state.fail_step(&self.started, paths, &error);
                return Err(error);
            }
        }
        Ok(())
    }
}
