//! Port: starts the worker processes of jobs and tells what they report.

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{
    DomainError, DownloadRun, IntendedStep, Job, JobFolder, JobId, JobProgress, JobResult, JobStep,
    ProviderId, RootId, StepRef, UserIdentity, VfsPath, text_enum,
};
use fdash_json::JsonObject;
use futures_util::future::BoxFuture;
use tokio::sync::mpsc::UnboundedReceiver;

use super::{
    ExitStatus, Held, IncomingStream, JobLogEntry, LeftFiles, PluginHostSpec, RecordedStepPage,
    RecordedStepPageRequest, WaitingLines,
};
use crate::plugins::PluginTaskOutput;
use crate::{JobAnswer, JobQuestion};

text_enum! {
    /// Why a worker process ended.
    WorkerExitReason {
        /// The worker sent its result and exited.
        Completed = "completed",
        /// It exited without a result (non-zero exit, signal, out of memory).
        Crashed = "crashed",
        /// No heartbeat within the configured timeout; the pool killed it.
        Unresponsive = "unresponsive",
        /// It did not stop within the grace period after a cancel request; the pool killed it.
        KilledAfterCancel = "killedAfterCancel",
        /// It sent an invalid message; the pool killed it.
        ProtocolError = "protocolError",
    }
}

/// Everything a worker reports, already validated and mapped to core types by the adapter.
#[derive(Debug)]
pub enum WorkerEvent {
    Progress(JobProgress),
    StepStarted {
        step_ref: StepRef,
        current: Option<VfsPath>,
    },
    StepsDone(Vec<JobStep>),
    /// Folders the job made or removed besides its steps.
    FoldersChanged(Vec<JobFolder>),
    /// Steps the worker is about to begin. It waits for `WorkerHandle::intents_recorded` with `batch`
    /// before it changes anything.
    StepsIntended {
        batch: u64,
        steps: Vec<IntendedStep>,
    },
    Question(JobQuestion),
    /// The file of a download job begins; its bytes come on this stream (ADR-0033).
    Download(Box<dyn IncomingStream>),
    /// There are lines to take. It comes only for the first that waits, because a plugin can write them faster than
    /// they are stored.
    Log(WaitingLines),
    Result(WorkerResult),
    /// Always the last event of a worker.
    Exited {
        reason: WorkerExitReason,
        status: ExitStatus,
        /// Its temporary files whose removal failed or did not end in time (a disk that hangs).
        left_files: Vec<VfsPath>,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub enum WorkerResult {
    Succeeded {
        result: Option<JobResult>,
        /// What a plugin task returned, read and mapped by the adapter (not yet validated).
        plugin_output: Option<PluginTaskOutput>,
    },
    Failed {
        /// What it did until then.
        result: Option<JobResult>,
        error: Option<DomainError>,
    },
    Cancelled {
        result: Option<JobResult>,
    },
}

#[derive(Debug, Clone)]
pub struct WorkerStartRequest {
    pub job: Job,
    /// What earlier attempts recorded about their steps (done, skipped, or begun without a known end),
    /// read page by page as the worker asks (F-07); [`NoRecordedSteps`] for a first run.
    pub recorded_steps: Arc<dyn RecordedStepSource>,
    /// What a plugin task needs to run its plugin (required for that kind).
    pub plugin_task: Option<PluginTaskLaunch>,
    /// The plugins a plan job's mounts and plugin operations need (absent when it needs none).
    pub plan_plugins: Option<PlanPluginsLaunch>,
    /// What a download job runs (required for that kind, ADR-0033).
    pub download: Option<DownloadLaunch>,
}

/// Where a worker's recorded steps come from: pages in keyset order (F-07), read only when the
/// worker asks, so a resume after millions of steps never holds them all in the server.
#[async_trait]
pub trait RecordedStepSource: fmt::Debug + Send + Sync {
    async fn page(&self, request: RecordedStepPageRequest)
    -> Result<RecordedStepPage, DomainError>;
}

/// The recorded steps of a first run: none.
#[derive(Debug, Clone, Copy, Default)]
pub struct NoRecordedSteps;

#[async_trait]
impl RecordedStepSource for NoRecordedSteps {
    async fn page(&self, _: RecordedStepPageRequest) -> Result<RecordedStepPage, DomainError> {
        Ok(RecordedStepPage::default())
    }
}

/// A download job's run (ADR-0033): its plugin operation, the items it packs and the file's name,
/// with the operation's plugin and the providers of mounts the items lie in.
#[derive(Debug, Clone, PartialEq)]
pub struct DownloadLaunch {
    pub run: DownloadRun,
    pub plugins: PlanPluginsLaunch,
}

/// The plugin code a plan job runs in sandboxes of its worker (ADR-0013): VFS providers of the
/// mounts it reads from, plugin operations it executes.
#[derive(Debug, Clone, PartialEq)]
pub struct PlanPluginsLaunch {
    pub plugins: Vec<PlanPlugin>,
    pub caller: UserIdentity,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PlanPlugin {
    pub plugin: PluginHostSpec,
    /// Full ids of the plugin's VFS providers (`<pluginId>.<id>`).
    pub providers: Vec<ProviderId>,
    /// Output kind of each of its operations, with the operation's id.
    pub operation_outputs: Vec<(String, StepOutput)>,
}

text_enum! {
    /// What a plugin operation writes: one of the domain's output kinds, or a download job's stream.
    StepOutput {
        File = "file",
        Directory = "directory",
        /// The browser's file (ADR-0033).
        Download = "download",
    }
}

/// How a plugin task runs (ADR-0013, ADR-0024): the plugin, what it may read, whom it acts for.
#[derive(Debug, Clone, PartialEq)]
pub struct PluginTaskLaunch {
    pub plugin: PluginHostSpec,
    /// Roots the task may read: its manifest grants reading and the job's owner may read them.
    pub readable_roots: Vec<RootId>,
    /// Hosts the task may reach over `http.fetch`: the manifest's `permissions.network` (brief 8.8).
    pub network: Vec<String>,
    pub caller: UserIdentity,
}

/// Control of one running worker.
#[async_trait]
pub trait WorkerHandle: fmt::Debug + Send + Sync {
    /// Asks the worker to stop. The pool escalates to killing it after the grace period.
    fn cancel(&self, reason: &str);

    /// Forwards an answer to the worker's pending question.
    fn answer(&self, answer: JobAnswer);

    /// Tells the worker that the steps of a `StepsIntended` event are stored, so it may begin them, or that
    /// they could not be (`stored`): then it begins only those that a resumed job recognises without that.
    fn intents_recorded(&self, batch: u64, stored: bool);

    /// Ends the worker for a restart: it is asked to stop, so it reports the steps it finished and
    /// removes its partial file, and is killed when it does not within a short grace period. Answers
    /// true once it has exited; its events are in the queue before that. False when it is still there
    /// some time after the kill: it hangs in the kernel, and nothing can end it now.
    async fn stop(&self) -> bool;

    /// Kills the worker's whole process group immediately. Returns once it has exited.
    async fn kill(&self);
}

/// A line for the log of the job, and with its fields for that of the server.
#[derive(Debug)]
pub struct WorkerLogLine {
    pub entry: JobLogEntry,
    pub fields: JsonObject,
    /// Until it is stored.
    pub held: Held,
}

#[derive(Debug)]
pub struct StartedWorker {
    pub handle: Arc<dyn WorkerHandle>,
    /// In order; `Exited` comes exactly once, last.
    pub events: UnboundedReceiver<WorkerEvent>,
}

/// The search for temporary files that `cleanup_orphans` began. It goes on whether or not anybody waits
/// for it.
pub struct OrphanCleanup {
    /// Ends with the search, with whether it looked everywhere and removed all it found.
    pub searched: BoxFuture<'static, bool>,
}

impl fmt::Debug for OrphanCleanup {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("OrphanCleanup")
            .finish_non_exhaustive()
    }
}

/// One of the searches that `search_again` began. It goes on whether or not anybody waits for it.
pub struct JobSearch {
    pub job_ids: Vec<JobId>,
    /// Ends with the search, with whether it looked everywhere and removed all it found.
    pub searched: BoxFuture<'static, bool>,
}

impl fmt::Debug for JobSearch {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("JobSearch")
            .field("job_ids", &self.job_ids)
            .finish_non_exhaustive()
    }
}

/// Starts and controls job worker processes. Process mechanics only: no queueing, no limits, no
/// status changes and no persistence (those belong to `JobCoordinator`, ADR-0007).
///
/// Promises:
/// - Exactly one worker process per started job, in its own process group.
/// - Every message from the worker is validated; an invalid one kills the worker
///   (`Exited` with `ProtocolError`).
/// - Heartbeat timeout and cancel grace period are enforced here, with values from configuration.
/// - A plan job gets the roots it touches; a plan that reads from mounted roots gets every root of
///   each mount chain (the archive's own root first). Plugin code (mount providers, plugin operation
///   steps) never runs in the worker: the worker starts a plugin sandbox process for it (ADR-0013),
///   which reads only what the worker serves it and writes only through the worker. Plugin operation
///   outputs use `StepStarted` partial files (STATUS C-70).
/// - A download job's worker announces its file's stream once, which is handed on as the `Download`
///   event; a second one, or one of another kind of job, is a protocol error.
/// - Steps recorded in earlier attempts reach the worker page by page, as it asks (F-07): the pool
///   reads each page from `recorded_steps` only then. A page that cannot be read fails the job
///   (`Result` with the error, then the worker is killed).
/// - Temporary files announced by `StepStarted` are removed through the root's `VfsProvider` when the
///   worker is killed or crashes, every one whose step was not reported done. The pool accepts an
///   announced file only when `is_partial_file_for(path, job_id)` holds, the path is not inside a mount
///   and it lies in a root the plan writes to; any other announced path is a protocol error. Created
///   directories are handled inside the pool; they are not events.
/// - The removal of temporary files is waited for at most 10 s; what is left is reported with `Exited`.
/// - A worker of another protocol version fails its job with `UNSUPPORTED` (reason
///   `incompatibleWorkerProtocol`, G19), reported as a `Result` before `Exited`.
#[async_trait]
pub trait WorkerPool: fmt::Debug + Send + Sync {
    fn start(&self, request: WorkerStartRequest) -> Result<StartedWorker, DomainError>;

    /// Kills worker processes left over from a previous server run (identified safely, never by PID
    /// alone) and removes their temporary files. Called once at startup. Returns once the leftover
    /// workers are killed; the temporary files are removed by a worker process in the background
    /// (principle 3, brief 14 item 9), and a job of `jobs` started meanwhile waits for it, reporting
    /// progress that is `waiting` until its worker starts (R-B1).
    async fn cleanup_orphans(&self, jobs: &[Job]) -> OrphanCleanup;

    /// Searches once more for temporary files of jobs whose search did not end, now without a limit on
    /// the entries it looks at. Answers at once, with every job in exactly one of the searches: those that
    /// use the same roots share one, so a root that does not answer only holds up the jobs that use it.
    /// Only a few run at a time, never two that share a root; the others wait for their turn. One of
    /// `jobs` that runs again waits for its search, from this call on.
    fn search_again(&self, jobs: &[Job]) -> Vec<JobSearch>;

    /// Removes temporary files that stayed after jobs of an earlier run had ended, in a worker process.
    /// Only a job they belong to that runs again waits for it, from this call on and not only once the
    /// answer is polled, because it would use the same names. A file in a root that is no longer
    /// configured cannot be reached and is only logged. The answer comes when the removal has ended,
    /// with whether nothing is left to try again.
    fn remove_left_files(&self, left: &[LeftFiles]) -> BoxFuture<'static, bool>;
}
