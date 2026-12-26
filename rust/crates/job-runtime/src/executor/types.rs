//! What the executor is given and what it answers.

use std::collections::HashMap;
use std::fmt;
use std::sync::Arc;

use fdash_application::Question;
use fdash_application::ports::{BlockingRoots, BlockingVfs, ByteReader, CancelSignal, Clock};
use fdash_domain::{
    ConflictResolution, DomainError, IntendedStep, JobFolder, JobId, JobProgress, JobResult,
    JobStep, OutputKind, Plan, PluginOperation, RecordedOutcome, RootKey, StepRef, VfsPath,
};
use fdash_json::JsonObject;

/// What earlier attempts of a job recorded about its steps.
pub type RecordedSteps = HashMap<StepRef, RecordedOutcome>;

/// Providers of the mounted roots a plan reads from.
pub type Mounts = HashMap<RootKey, Arc<dyn BlockingVfs>>;

/// The user's answer to a question about a conflict or a name the target cannot store.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ConflictAnswer {
    pub resolution: ConflictResolution,
    /// For every remaining conflict of the job.
    pub apply_to_all: bool,
}

/// What becomes of the wait for a record when the job is cancelled.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WhenCancelled {
    /// The steps are not going to begin: the wait ends, and new ones are not even sent.
    GiveUp,
    /// The job goes on after them all the same. The wait ends with the worker at the latest, which the
    /// supervisor kills some time after a cancel.
    WaitOn,
}

/// Where the executor reports to; the worker runtime turns these into messages.
pub trait ExecutionReporter: fmt::Debug + Send + Sync {
    /// Already throttled by the executor (at most four per second, brief 7.3).
    fn progress(&self, progress: &JobProgress);
    /// A step begins; `partial` is the temporary file it writes, deleted if the worker is killed.
    fn step_started(
        &self,
        step_ref: &StepRef,
        current: Option<&VfsPath>,
        partial: Option<&VfsPath>,
    );
    fn step_done(&self, step: &JobStep);
    /// The job made or removed a folder, after it did.
    fn folder_changed(&self, folder: &JobFolder);
    /// Returns when the steps are recorded durably, so they may begin, or, with
    /// [`WhenCancelled::GiveUp`], when the job is cancelled (check that before going on). Until then
    /// nothing of them may change a file. False when they are not recorded: a step that a resumed job does not
    /// recognise without its record must not begin.
    fn steps_intended(&self, steps: &[IntendedStep], when_cancelled: WhenCancelled) -> bool;
    /// Asks the user about a conflict or a name and waits; `None` when the job is cancelled meanwhile.
    fn ask(&self, question: Question) -> Option<ConflictAnswer>;
    fn warn(&self, message: &str, fields: Option<JsonObject>);
}

/// What a plan job runs with.
#[derive(Debug)]
pub struct ExecutionInput<'a> {
    pub job_id: &'a JobId,
    pub plan: &'a Plan,
    pub roots: &'a dyn BlockingRoots,
    /// Finished steps are not done again (brief 7.4).
    pub recorded_steps: &'a RecordedSteps,
    /// An earlier attempt began the plan, also when it recorded no step (a resumed or retried job).
    pub continues: bool,
    pub signal: &'a CancelSignal,
    pub reporter: &'a dyn ExecutionReporter,
    pub clock: &'a dyn Clock,
    /// Compare checksums, not only sizes, before a cross-device move deletes its source.
    pub verify_checksum: bool,
    /// Providers of the mounted roots the plan reads from, opened before it runs.
    pub mounts: &'a Mounts,
    /// Runs plugin operations in sandboxes; without it they fail as unsupported.
    pub plugins: Option<&'a dyn PluginOperationRunner>,
}

/// Where a plugin operation's code runs (a sandbox of the worker, ADR-0013).
pub trait PluginOperationRunner: fmt::Debug + Send + Sync {
    /// The manifest `output` of the operation; `None` when the plugin does not declare it.
    fn output_kind(&self, plugin_id: &str, operation_id: &str) -> Option<OutputKind>;
    /// Runs the operation; returns after every output it began was written or failed.
    fn run(&self, operation: &PluginOperation, io: &dyn OperationIo) -> Result<(), DomainError>;
}

/// Writes one output file from the plugin's bytes into place.
pub trait OutputSink: Send {
    fn write(self: Box<Self>, data: &mut dyn ByteReader) -> Result<(), DomainError>;
}

/// What a plugin operation says about the work ahead of it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct InputTotals {
    pub bytes: Option<u64>,
    pub items: Option<u64>,
}

/// What the executor gives a running plugin operation: read access to its inputs, its declared outputs
/// as the only places it writes (partial files, conflict policy, steps), and progress. A plugin may do
/// several of these at once, each in a thread of its own.
pub trait OperationIo: Sync {
    fn signal(&self) -> &CancelSignal;
    /// The provider to read an input (or an item below one) from; `PERMISSION_DENIED` elsewhere.
    fn input(&self, path: &VfsPath) -> Result<Arc<dyn BlockingVfs>, DomainError>;
    fn mkdir(&self, path: &VfsPath) -> Result<(), DomainError>;
    /// A sink for the file, or `None` when the conflict policy skips it.
    fn begin(
        &self,
        path: &VfsPath,
        mtime_ms: Option<i64>,
    ) -> Result<Option<Box<dyn OutputSink + '_>>, DomainError>;
    fn progress(&self, totals: InputTotals);
    /// Bytes of the inputs the plugin read (a download job's progress, ADR-0033).
    fn input_bytes(&self, _bytes: u64) {}
}

/// How a job ended, and what there is to say about it.
#[derive(Debug, Clone, PartialEq)]
pub struct ExecutionOutcome {
    pub status: ExecutionStatus,
    pub result: JobResult,
}

#[derive(Debug, Clone, PartialEq)]
pub enum ExecutionStatus {
    Succeeded,
    Cancelled,
    Failed(DomainError),
}

impl ExecutionOutcome {
    /// Without a summary.
    pub fn new(status: ExecutionStatus) -> Self {
        let result = JobResult::default();
        Self { status, result }
    }

    /// Failed without a summary.
    pub fn failed(error: DomainError) -> Self {
        Self::new(ExecutionStatus::Failed(error))
    }
}
