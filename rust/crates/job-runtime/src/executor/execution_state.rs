//! What all parts of one plan execution share: step numbers, progress, skips and warnings.

use std::collections::HashSet;
use std::sync::Arc;

use fdash_application::ports::{BlockingVfs, ListOptions};
use fdash_application::{Question, list_all_entries_blocking};
use fdash_domain::{
    DomainError, DomainErrorCode, Entry, EntryKind, EntryName, FolderChange, IntendedStep,
    ItemMark, JobFolder, JobStep, JobStepStatus, StepEnding, StepRef, VfsPath, partial_file_name,
};
use fdash_json::{Json, WireText};

use super::conflict_resolver::ConflictAnswers;
use super::folder_markers::FolderMarkers;
use super::folder_views::FolderViews;
use super::kept_sources::KeptSources;
use super::progress_tracker::ProgressTracker;
use super::replace_file::LostParts;
use super::step_window::StepWindow;
use super::target_names::NameAnswers;
use super::types::{ConflictAnswer, ExecutionInput, WhenCancelled};

/// Shared state of one plan execution: step numbering, progress, skips and warnings. The parts that
/// keep something of their own have methods on it in their files.
#[derive(Debug)]
pub(super) struct ExecutionState<'a> {
    pub(super) input: &'a ExecutionInput<'a>,
    pub(super) progress: ProgressTracker<'a>,
    /// The user's answer for every conflict of the job.
    pub(super) conflicts: ConflictAnswers,
    /// Names the target roots cannot store (G45), asked about in the scan phase.
    pub(super) names: NameAnswers,
    /// Prepared file steps that did not run yet; everything else runs them first.
    pub(super) window: StepWindow,
    /// Knows which source and target folders are one folder behind two paths.
    pub(super) views: FolderViews,
    /// Marks the folder an operation writes into while its source is walked.
    pub(super) markers: FolderMarkers,
    /// Items nothing may delete or replace, because an earlier step did not take them.
    pub(super) kept: KeptSources<'a>,
    /// Steps recorded as done whose result is gone.
    pub(super) repeated: HashSet<StepRef>,
    pub(super) warnings: Vec<WireText>,
    /// Told at the end, once for each kind.
    pub(super) lost_parts: LostParts,
    /// Operations whose folder could not be checked against its target in the scan phase.
    pub(super) unmarked: HashSet<usize>,
    pub(super) items_skipped: u64,
    seq: u64,
}

/// A step that was announced.
#[derive(Debug, Clone)]
pub(super) struct StartedStep {
    seq: u64,
    pub(super) operation_index: usize,
    step_ref: StepRef,
    /// The temporary file of a step that writes; `None` also when its target is a root.
    pub(super) partial: Option<VfsPath>,
}

/// Why a step leaves its item as it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum SkipReason {
    /// The conflict policy or the user says so.
    Chosen,
    /// The job itself does not do it, so its source must stay.
    Kept,
}

/// What is recorded of an ended step: where it took its item, where it put it, and how.
#[derive(Debug, Clone, Copy, Default)]
pub(super) struct StepPaths<'p> {
    pub(super) source: Option<&'p VfsPath>,
    pub(super) target: Option<&'p VfsPath>,
    pub(super) ending: Option<StepEnding>,
    pub(super) made: Option<&'p Entry>,
}

impl<'p> StepPaths<'p> {
    pub(super) fn between(source: &'p VfsPath, target: &'p VfsPath) -> Self {
        Self {
            source: Some(source),
            target: Some(target),
            ..Self::default()
        }
    }

    pub(super) fn ending(self, ending: impl Into<Option<StepEnding>>) -> Self {
        let ending = ending.into();
        Self { ending, ..self }
    }

    /// `made` as it was found after the step, `None` when that cannot be told.
    pub(super) fn made(self, made: Option<&'p Entry>) -> Self {
        Self { made, ..self }
    }
}

impl<'a> ExecutionState<'a> {
    pub(super) fn new(input: &'a ExecutionInput<'a>) -> Self {
        Self {
            input,
            progress: ProgressTracker::new(input.clock, input.reporter),
            conflicts: ConflictAnswers::default(),
            names: NameAnswers::default(),
            window: StepWindow::default(),
            views: FolderViews::default(),
            markers: FolderMarkers::default(),
            kept: KeptSources::new(input),
            repeated: HashSet::new(),
            warnings: Vec::new(),
            lost_parts: LostParts::default(),
            unmarked: HashSet::new(),
            items_skipped: 0,
            seq: 0,
        }
    }

    pub(super) fn provider(&self, path: &VfsPath) -> Result<Arc<dyn BlockingVfs>, DomainError> {
        provider_of(self.input, path)
    }

    pub(super) fn stat(&self, path: &VfsPath) -> Result<Entry, DomainError> {
        self.provider(path)?.stat(path)
    }

    /// Every entry of a folder, over all pages of its listing.
    pub(super) fn list(&self, path: &VfsPath) -> Result<Vec<Entry>, DomainError> {
        let options = ListOptions {
            signal: Some(self.input.signal.clone()),
            child_counts: false,
            ..ListOptions::default()
        };
        list_all_entries_blocking(&*self.provider(path)?, path, options)
    }

    /// `CANCELLED` once the user cancelled; checked between items and at every chunk.
    pub(super) fn check_cancelled(&self) -> Result<(), DomainError> {
        if self.input.signal.is_cancelled() {
            return Err(cancelled());
        }
        Ok(())
    }

    /// Records steps before they begin (brief 7.4). `CANCELLED` when the job was cancelled meanwhile:
    /// then they may not begin. Answers whether they are recorded.
    ///
    /// Without any record a resumed job finds the files as they are and judges by those, so they may begin all the
    /// same. But where an earlier attempt recorded one of them, that record would stay and be taken for what this
    /// attempt did, by a later one and by an undo (ADR-0055): then they fail.
    pub(super) fn intend(&self, steps: &[IntendedStep]) -> Result<bool, DomainError> {
        let reporter = self.input.reporter;
        let is_recorded = reporter.steps_intended(steps, WhenCancelled::GiveUp);
        self.check_cancelled()?;
        let earlier = self.input.recorded_steps;
        if !is_recorded && steps.iter().any(|it| earlier.contains_key(&it.step_ref)) {
            return Err(not_recorded());
        }
        Ok(is_recorded)
    }

    /// Records a step that must not begin without its record: a resumed job could do it a second time.
    pub(super) fn intend_for_certain(&self, step: IntendedStep) -> Result<(), DomainError> {
        let reporter = self.input.reporter;
        let is_recorded = reporter.steps_intended(&[step], WhenCancelled::GiveUp);
        self.check_cancelled()?;
        if is_recorded {
            return Ok(());
        }
        Err(not_recorded())
    }

    /// Asks the user, after the steps decided before ran: the answer may take long.
    pub(super) fn ask(&mut self, question: Question) -> Result<ConflictAnswer, DomainError> {
        self.run_steps()?;
        let reporter = self.input.reporter;
        self.without_marker(|| reporter.ask(question).ok_or_else(cancelled))
    }

    /// Starts a numbered step and announces it. A step that writes to `writes_to` gets its temporary
    /// file `.fdash-partial-<jobId>-<seq>` next to it (brief 7.5), announced before anything is
    /// written.
    pub(super) fn start_step(
        &mut self,
        operation_index: usize,
        step_ref: &StepRef,
        current: Option<&VfsPath>,
        writes_to: Option<&VfsPath>,
    ) -> StartedStep {
        self.seq += 1;
        let folder = writes_to.and_then(VfsPath::parent);
        let partial = folder.map(|folder| self.partial_in(&folder));
        self.progress.current(current);
        self.input
            .reporter
            .step_started(step_ref, current, partial.as_ref());
        StartedStep {
            seq: self.seq,
            operation_index,
            step_ref: step_ref.clone(),
            partial,
        }
    }

    /// A temporary file of step `step_ref` in `folder`, announced like the one of a step that writes.
    /// `name` is that of an earlier one in another folder, to use it again.
    pub(super) fn temporary_in(
        &mut self,
        step_ref: &StepRef,
        folder: &VfsPath,
        name: Option<&EntryName>,
    ) -> VfsPath {
        let path = if let Some(name) = name {
            folder.child(name)
        } else {
            self.seq += 1;
            self.partial_in(folder)
        };
        self.input
            .reporter
            .step_started(step_ref, Some(folder), Some(&path));
        path
    }

    fn partial_in(&self, folder: &VfsPath) -> VfsPath {
        folder.child(&partial_file_name(self.input.job_id, self.seq, None))
    }

    /// Records the step and counts its item.
    pub(super) fn finish_step(&mut self, step: &StartedStep, paths: StepPaths<'_>, bytes: u64) {
        self.record_done(step, paths, bytes);
        self.progress.add_items(1);
    }

    /// Records a step whose item was counted before.
    pub(super) fn record_done(&self, step: &StartedStep, paths: StepPaths<'_>, bytes: u64) {
        self.report_end(step, JobStepStatus::Done, paths, bytes, None);
    }

    /// Records a step whose item stays as it is.
    pub(super) fn skip_step(
        &mut self,
        step: &StartedStep,
        paths: StepPaths<'_>,
        reason: SkipReason,
    ) {
        self.items_skipped += 1;
        match reason {
            SkipReason::Chosen => self.kept.skipped(&step.step_ref),
            SkipReason::Kept => self.kept.keep(&step.step_ref),
        }
        self.report_end(step, JobStepStatus::Skipped, paths, 0, None);
    }

    /// A step that failed is recorded with its code before the job stops.
    pub(super) fn fail_step(&self, step: &StartedStep, paths: StepPaths<'_>, error: &DomainError) {
        if error.code != DomainErrorCode::Cancelled {
            self.report_end(step, JobStepStatus::Failed, paths, 0, Some(error.code));
        }
    }

    fn report_end(
        &self,
        step: &StartedStep,
        status: JobStepStatus,
        paths: StepPaths<'_>,
        bytes: u64,
        error_code: Option<DomainErrorCode>,
    ) {
        self.input.reporter.step_done(&JobStep {
            seq: step.seq,
            operation_index: step.operation_index,
            step_ref: step.step_ref.clone(),
            source: paths.source.cloned(),
            target: paths.target.cloned(),
            status,
            bytes,
            error_code,
            ending: paths.ending,
            made: paths.made.map(ItemMark::of),
        });
    }

    /// Records the folder that operation `operation_index` has just made at `path`. One that cannot be looked up
    /// is not recorded: an undo then leaves it.
    pub(super) fn folder_made(&self, operation_index: usize, path: &VfsPath) {
        if let Ok(folder) = self.stat(path)
            && folder.kind == EntryKind::Directory
        {
            let change = FolderChange::Made(ItemMark::of(&folder));
            self.report_folder(operation_index, path, change);
        }
    }

    pub(super) fn folder_removed(&self, operation_index: usize, path: &VfsPath) {
        self.report_folder(operation_index, path, FolderChange::Removed);
    }

    fn report_folder(&self, operation_index: usize, path: &VfsPath, change: FolderChange) {
        self.input.reporter.folder_changed(&JobFolder {
            operation_index,
            path: path.clone(),
            change,
        });
    }

    /// Whether `path` holds an item an earlier step did not take (`KeptSources`), so that it must stay;
    /// then the user is told. Ask before anything deletes or replaces it.
    pub(super) fn must_keep(&mut self, path: &VfsPath) -> bool {
        let is_kept = self.kept.has(path);
        if is_kept {
            let message = "Kept, because an earlier step left it or an item in it alone, or its copy was changed or removed";
            self.warn(message, path);
        }
        is_kept
    }

    pub(super) fn warn(&mut self, message: &str, path: &VfsPath) {
        self.warnings.push(format!("{message}: {path}").into());
        let fields = [("path", Json::from(path.to_string()))];
        self.input
            .reporter
            .warn(message, Some(fields.into_iter().collect()));
    }
}

/// The provider of a path's root. A mounted root (an archive) was opened before the plan ran
/// (`ExecutionInput::mounts`); it is read-only, so writing into it fails with `ROOT_READ_ONLY`.
pub(super) fn provider_of(
    input: &ExecutionInput<'_>,
    path: &VfsPath,
) -> Result<Arc<dyn BlockingVfs>, DomainError> {
    if path.mount().is_none() {
        return input.roots.provider(path.root_id());
    }
    let mounted = input.mounts.get(path.root_key()).map(Arc::clone);
    mounted.ok_or_else(|| {
        let message = "This job cannot open the archive this path is in";
        error_at(DomainErrorCode::Unsupported, message, path)
    })
}

/// Whether the root of a path tells names of different case apart; one that cannot be asked does.
pub(super) fn is_case_sensitive(input: &ExecutionInput<'_>, path: &VfsPath) -> bool {
    let provider = match path.mount() {
        None => input.roots.provider(path.root_id()).ok(),
        Some(_) => None,
    };
    provider.is_none_or(|provider| provider.capabilities().case_sensitive)
}

pub(super) fn not_recorded() -> DomainError {
    let message = "What the job is about to do could not be stored, so it did not do it";
    let error = DomainError::new(DomainErrorCode::IoError, message);
    error.with_details([("reason", "notRecorded".into())])
}

pub(super) fn cancelled() -> DomainError {
    DomainError::new(DomainErrorCode::Cancelled, "The job was cancelled")
}

/// An error about the item at `path`.
pub(super) fn error_at(code: DomainErrorCode, message: &str, path: &VfsPath) -> DomainError {
    DomainError::new(code, message).with_details([("path", path.to_string().into())])
}
