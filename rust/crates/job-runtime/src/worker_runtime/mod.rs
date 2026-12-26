//! Runs the one job of a worker process and talks with its supervisor.
//!
//! Four threads serve a job, without async code (rust-plan.md, section 5): the one that calls
//! [`run_worker`] reads messages, one runs the job and makes its file calls, one sends the heartbeat, and
//! the transport writes with its own.

mod cleanup_job;
mod heartbeat;
mod incompatible_protocol;
mod job_context;
mod job_thread;
mod outbox;
mod pending_questions;
mod plan_job;
mod recorded_steps;
mod replies;
pub(crate) mod results;
mod step_reports;
mod stream_claims;
mod write_file_contents;

use std::fmt;
use std::ops::ControlFlow;
use std::sync::Arc;
use std::time::Duration;

use fdash_adapters::vfs::FileCallWatch;
use fdash_application::Answer;
use fdash_application::ports::{BlockingRoots, Clock, LinkEvent, LinkEvents, MessageTransport};
use fdash_contracts::{
    Contract as _, Json, SupervisorToWorker, SupervisorToWorkerRecordedSteps,
    SupervisorToWorkerStart, WorkerJob, WorkerJobDownload, WorkerJobPlan, WorkerJobPluginTask,
    WorkerJobTextScan, WorkerRoot, WorkerToSupervisor, WorkerToSupervisorLogLevel,
    WorkerToSupervisorResult,
};
use fdash_core_api::wire::conflict_resolution_from_dto;
use fdash_domain::{DomainError, Plan, VfsPath};

use self::heartbeat::Heartbeat;
use self::incompatible_protocol::incompatible_protocol_result;
use self::job_thread::JobThread;
use self::recorded_steps::add_recorded;
use crate::executor::{ExecutionOutcome, Mounts, RecordedSteps};

pub use self::job_context::JobContext;
pub use self::outbox::Outbox;
pub use self::plan_job::{PlanPluginSupport, RunPlan};
pub use self::replies::Replies;

/// How the worker process ends, for the worker pool (brief 7.3).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkerExit {
    /// The job has a result, or the supervisor is gone.
    Completed,
    /// The supervisor sent something that this worker does not understand.
    ProtocolError,
}

impl WorkerExit {
    pub fn code(self) -> u8 {
        match self {
            Self::Completed => 0,
            Self::ProtocolError => 70,
        }
    }
}

/// How long the worker waits for its job to end after the supervisor is gone.
const JOB_GRACE: Duration = Duration::from_secs(2);

/// What the runtime needs from the process it runs in.
#[derive(Debug, Clone)]
pub struct WorkerOptions {
    pub clock: Arc<dyn Clock>,
    pub roots: Arc<dyn RootSource>,
    /// Runs plugins in sandbox processes; without it plugin tasks and downloads fail as unsupported.
    pub plugins: Option<Arc<dyn PluginJobs>>,
}

/// Builds the roots a job touches from the supervisor's description (local disks in v1).
pub trait RootSource: fmt::Debug + Send + Sync {
    /// `calls` watches the file calls for the heartbeat; without it none are watched.
    fn open(
        &self,
        roots: &[WorkerRoot],
        calls: Option<Arc<FileCallWatch>>,
    ) -> Result<Arc<dyn BlockingRoots>, DomainError>;
}

/// The parts of jobs that run plugin code, in sandbox processes of this worker (ADR-0013). Each method
/// runs in the thread of the job and returns when its sandboxes have ended.
pub trait PluginJobs: fmt::Debug + Send + Sync {
    /// Runs a plugin task and answers the last message of the worker (ADR-0024).
    fn run_task(
        &self,
        job: &WorkerJobPluginTask,
        roots: &Arc<dyn BlockingRoots>,
        context: &Arc<JobContext>,
    ) -> WorkerToSupervisorResult;

    /// Runs a download: its file goes on [`JobContext::open_download`] (ADR-0033).
    fn run_download(
        &self,
        job: &WorkerJobDownload,
        roots: &Arc<dyn BlockingRoots>,
        context: &Arc<JobContext>,
    ) -> ExecutionOutcome;

    /// Opens the mounts a plan reads from, starts the plugins of its operations, and calls `run` with
    /// them. Fails without `run` when a mount cannot be opened.
    fn run_plan(
        &self,
        job: &WorkerJobPlan,
        plan: &Plan,
        roots: &Arc<dyn BlockingRoots>,
        context: &Arc<JobContext>,
        run: RunPlan<'_>,
    ) -> ExecutionOutcome;

    /// Opens the archives that the file of a scan lies in and calls `run` with them. Fails without `run` when one
    /// cannot be opened.
    fn run_scan(
        &self,
        job: &WorkerJobTextScan,
        file: &VfsPath,
        roots: &Arc<dyn BlockingRoots>,
        context: &Arc<JobContext>,
        run: &dyn Fn(&Mounts) -> ExecutionOutcome,
    ) -> ExecutionOutcome;
}

/// Serves one job over the link to the supervisor (brief 7.1, 7.3): announces readiness, validates every
/// message, sends heartbeats while a job runs, executes it and reports progress, steps in batches,
/// questions and the result. It returns when the supervisor disconnects, so an orphaned worker never
/// keeps working. The caller then waits until what was sent is written, and ends the process, which ends
/// a job that hangs in a call.
pub fn run_worker(
    link: &Arc<dyn MessageTransport>,
    mut events: LinkEvents,
    options: WorkerOptions,
) -> WorkerExit {
    let context = Arc::new(JobContext::new(
        Arc::clone(link),
        Arc::clone(&options.clock),
    ));
    context.outbox().send(&WorkerToSupervisor::Ready);
    let mut worker = Worker {
        context,
        options,
        heartbeat: None,
        job: Phase::Waiting,
    };
    let exit = loop {
        let next = match events.blocking_recv() {
            Some(LinkEvent::Message(message, _)) => worker.handle(message),
            Some(LinkEvent::Stream(stream)) => {
                worker.context.streams.offer(stream);
                ControlFlow::Continue(())
            }
            Some(LinkEvent::Invalid(_)) => ControlFlow::Break(WorkerExit::ProtocolError),
            // Closed by the job after its result, or by the supervisor.
            Some(LinkEvent::Disconnected | LinkEvent::Exited(_)) | None => {
                ControlFlow::Break(WorkerExit::Completed)
            }
        };
        if let ControlFlow::Break(exit) = next {
            break exit;
        }
    };
    link.close();
    worker.context.cancel();
    worker.context.steps.close();
    worker.context.streams.close();
    worker.context.store().close();
    if let Phase::Running(job) = worker.job {
        job.wait(JOB_GRACE);
    }
    exit
}

#[derive(Debug)]
enum Phase {
    /// No job yet.
    Waiting,
    /// A plan job waits for further pages of recorded steps before it runs (F-07).
    AwaitingSteps {
        job: Box<WorkerJobPlan>,
        steps: RecordedSteps,
    },
    Running(JobThread),
}

#[derive(Debug)]
struct Worker {
    context: Arc<JobContext>,
    options: WorkerOptions,
    /// Beats from the start of the job to the end of the worker, also with the calls it watches.
    heartbeat: Option<(Heartbeat, Option<Arc<FileCallWatch>>)>,
    job: Phase,
}

type Next = ControlFlow<WorkerExit>;

impl Worker {
    fn handle(&mut self, message: Json) -> Next {
        if let Some(result) = incompatible_protocol_result(&message) {
            self.context.outbox().send_result(result);
            return ControlFlow::Break(WorkerExit::ProtocolError);
        }
        match SupervisorToWorker::parse(message) {
            Ok(message) => self.dispatch(message),
            Err(_) => self.refuse("Invalid message from supervisor"),
        }
    }

    fn refuse(&self, reason: &str) -> Next {
        let level = WorkerToSupervisorLogLevel::Error;
        self.context.outbox().log(level, reason, None);
        ControlFlow::Break(WorkerExit::ProtocolError)
    }

    fn dispatch(&mut self, message: SupervisorToWorker) -> Next {
        let context = &self.context;
        match message {
            SupervisorToWorker::Start(start) => return self.start(start),
            SupervisorToWorker::RecordedSteps(page) => return self.recorded_steps(&page),
            SupervisorToWorker::Cancel(_) => return self.cancel(),
            SupervisorToWorker::IntentsRecorded(recorded) => {
                context.steps.recorded(recorded.batch, !recorded.failed);
            }
            SupervisorToWorker::Answer(answer) => {
                let resolution = Answer::Conflict {
                    resolution: conflict_resolution_from_dto(answer.resolution),
                    apply_to_all: answer.apply_to_all,
                };
                context.questions.answered(&answer.question_id, resolution);
            }
            SupervisorToWorker::Choice(choice) => {
                let chosen = Answer::Choice(choice.choice);
                context.questions.answered(&choice.question_id, chosen);
            }
            SupervisorToWorker::StoreResult(result) => {
                context.store().answered(result.request_id, result);
            }
        }
        ControlFlow::Continue(())
    }

    fn start(&mut self, start: SupervisorToWorkerStart) -> Next {
        if self.heartbeat.is_some() {
            return self.refuse("A second start message");
        }
        let calls = start.synchronous_file_calls.then(Arc::default);
        let interval = Duration::from_millis(start.heartbeat_interval_ms);
        match Heartbeat::start(Arc::clone(&self.context), interval, calls.clone()) {
            Ok(heartbeat) => self.heartbeat = Some((heartbeat, calls)),
            Err(error) => return self.cannot_run(&error),
        }
        let mut steps = RecordedSteps::default();
        match start.job {
            WorkerJob::Plan(job) => {
                if add_recorded(&mut steps, &job.recorded_steps).is_err() {
                    return self.refuse(INVALID_STEPS);
                }
                if job.more_recorded_steps == Some(true) {
                    let job = Box::new(job);
                    self.job = Phase::AwaitingSteps { job, steps };
                    let outbox = self.context.outbox();
                    outbox.send(&WorkerToSupervisor::NextRecordedSteps);
                    return ControlFlow::Continue(());
                }
                self.run(WorkerJob::Plan(job), steps)
            }
            job => self.run(job, steps),
        }
    }

    fn recorded_steps(&mut self, page: &SupervisorToWorkerRecordedSteps) -> Next {
        match std::mem::replace(&mut self.job, Phase::Waiting) {
            Phase::AwaitingSteps { job, mut steps } => {
                if add_recorded(&mut steps, &page.steps).is_err() {
                    return self.refuse(INVALID_STEPS);
                }
                if !page.more {
                    return self.run(WorkerJob::Plan(*job), steps);
                }
                self.job = Phase::AwaitingSteps { job, steps };
                let outbox = self.context.outbox();
                outbox.send(&WorkerToSupervisor::NextRecordedSteps);
                ControlFlow::Continue(())
            }
            other => {
                self.job = other;
                self.refuse("Recorded steps that were not asked for")
            }
        }
    }

    fn cancel(&mut self) -> Next {
        self.context.cancel();
        if matches!(self.job, Phase::Running(_)) {
            return ControlFlow::Continue(());
        }
        // Not executing yet (no job, or still receiving recorded steps): nothing to undo.
        self.context.outbox().send_result(results::cancelled());
        ControlFlow::Break(WorkerExit::Completed)
    }

    fn run(&mut self, job: WorkerJob, steps: RecordedSteps) -> Next {
        let calls = self.heartbeat.as_ref().and_then(|(_, calls)| calls.clone());
        let context = Arc::clone(&self.context);
        match JobThread::start(job, steps, calls, self.options.clone(), context) {
            Ok(thread) => {
                self.job = Phase::Running(thread);
                ControlFlow::Continue(())
            }
            Err(error) => self.cannot_run(&error),
        }
    }

    /// The system gives no further thread.
    fn cannot_run(&self, error: &std::io::Error) -> Next {
        let result = results::failed(&job_thread::unexpected(&error.to_string()));
        self.context.outbox().send_result(result);
        ControlFlow::Break(WorkerExit::Completed)
    }
}

const INVALID_STEPS: &str = "Recorded steps that cannot be read";
