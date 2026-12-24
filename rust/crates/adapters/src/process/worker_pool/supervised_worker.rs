//! Counterpart of `packages/adapters-node/src/process/supervised-worker.ts`.

use std::sync::Arc;

use fdash_application::ports::{
    ExitStatus, IncomingStream, JobLogEntry, KillSignal, LinkEvent, ManagedProcess, StartedProcess,
    WorkerEvent, WorkerExitReason, WorkerStartRequest,
};
use fdash_contracts::{
    Contract as _, SupervisorToWorker, SupervisorToWorkerIntentsRecorded,
    SupervisorToWorkerRecordedSteps, WORKER_PROTOCOL_VERSION, Wire as _, WorkerRecordedStep,
    WorkerRoot, WorkerToSupervisor, WorkerToSupervisorLog, announced_worker_protocol_version,
    incompatible_worker_protocol_details,
};
use fdash_core_api::wire::{progress_from_dto, question_from_dto, step_from_dto};
use fdash_domain::{DomainError, DomainErrorCode, JobId, JobStep};
use fdash_json::{Json, from_integer};
use tokio::time::{Instant, sleep_until};

use super::announced_partials::AnnouncedPartials;
use super::download_stream::DownloadStream;
use super::handle::{Command, WorkerLink};
use super::messages::{answer_message, log_level, step_started, steps_intended, worker_result};
use super::options::WorkerPoolOptions;
use super::plugin_jobs::serve_store_request;
use super::recorded_steps::RecordedStepPager;
use super::spawn_worker;
use super::start_job::{plan_job, plugin_job, start_message};
use super::stop::{Escalation, WorkerStop};

mod failures;

/// One job's worker process under supervision (brief 7.1, 7.3, 7.4): checks every message, enforces
/// the heartbeat timeout and the cancel escalation, pages recorded steps on request, and removes the
/// partial files of steps not reported done when the worker ends without finishing.
///
/// One task runs it and owns this state, so nothing here is locked.
#[derive(Debug)]
pub(super) struct SupervisedWorker {
    options: Arc<WorkerPoolOptions>,
    request: WorkerStartRequest,
    roots: Vec<WorkerRoot>,
    link: WorkerLink,
    stop: WorkerStop,
    partials: AnnouncedPartials,
    /// Recorded steps not yet sent; the worker asks for them page by page (F-07).
    recorded: RecordedStepPager,
    /// When it is killed as unresponsive unless a message comes.
    heartbeat: Option<Instant>,
    /// Why it was killed.
    reason: Option<WorkerExitReason>,
    is_ready: bool,
    is_started: bool,
    has_result: bool,
    download: DownloadStream,
}

impl SupervisedWorker {
    pub(super) fn new(
        options: Arc<WorkerPoolOptions>,
        request: WorkerStartRequest,
        roots: Vec<WorkerRoot>,
        link: WorkerLink,
    ) -> Self {
        Self {
            partials: AnnouncedPartials::new(&request.job),
            recorded: RecordedStepPager::new(Arc::clone(&request.recorded_steps)),
            download: DownloadStream::new(request.job.kind),
            options,
            request,
            roots,
            link,
            stop: WorkerStop::default(),
            heartbeat: None,
            reason: None,
            is_ready: false,
            is_started: false,
            has_result: false,
        }
    }

    pub(super) fn job_id(&self) -> &JobId {
        &self.request.job.id
    }

    pub(super) fn link(&mut self) -> &mut WorkerLink {
        &mut self.link
    }

    pub(super) fn spawn(&self) -> Result<StartedProcess, DomainError> {
        spawn_worker(&self.options, self.job_id().as_str()).map_err(|error| {
            let message = "The worker could not be started";
            DomainError::new(DomainErrorCode::IoError, message).with_details([
                ("jobId", self.job_id().as_str().into()),
                ("reason", error.message.into()),
            ])
        })
    }

    /// Runs until the process has ended and its end is reported.
    pub(super) async fn supervise(mut self, started: StartedProcess) {
        let StartedProcess {
            process,
            mut events,
        } = started;
        self.expect_message();
        // The order matters: a worker that sends without a pause must not hold up a cancel or its
        // escalation, and one whose messages wait to be read is not unresponsive.
        let status = loop {
            tokio::select! {
                biased;
                command = WorkerLink::command(&mut self.link.commands) => self.obey(command, &process),
                escalation = self.stop.due() => self.escalate(escalation, &process),
                event = events.recv() => match event {
                    Some(LinkEvent::Message(message)) => self.receive(message, &process),
                    Some(LinkEvent::Stream(stream)) => {
                        let file = self.download.arrive(stream);
                        self.hand_on(file);
                    }
                    Some(LinkEvent::Disconnected) => {}
                    Some(LinkEvent::Exited(status)) => break status,
                    None => break ExitStatus::Unknown,
                },
                page = self.recorded.page() => self.send_recorded(page, &process),
                () = until(self.heartbeat) => self.unresponsive(&process),
            }
        };
        self.exited(status).await;
    }

    fn obey(&mut self, command: Command, process: &Arc<dyn ManagedProcess>) {
        match command {
            Command::Cancel { reason } => {
                self.stop.cancel(&reason, &**process, &self.options.limits);
            }
            Command::Stop => self.stop.restart(&**process),
            Command::Kill => process.kill(KillSignal::Kill),
            Command::Answer(answer) => send(&**process, &answer_message(answer)),
            Command::IntentsRecorded { batch } => {
                let recorded = SupervisorToWorkerIntentsRecorded { batch };
                send(&**process, &SupervisorToWorker::IntentsRecorded(recorded));
            }
        }
    }

    fn escalate(&mut self, escalation: Escalation, process: &Arc<dyn ManagedProcess>) {
        if escalation == Escalation::Term {
            self.reason
                .get_or_insert(WorkerExitReason::KilledAfterCancel);
        }
        self.stop
            .escalate(escalation, &**process, &self.options.limits);
    }

    fn expect_message(&mut self) {
        self.heartbeat = Some(Instant::now() + self.options.limits.heartbeat_timeout);
    }

    fn unresponsive(&mut self, process: &Arc<dyn ManagedProcess>) {
        self.heartbeat = None;
        let message = "A worker stopped responding; killing it";
        self.options.logger.warn(message, [self.job_field()]);
        self.kill(WorkerExitReason::Unresponsive, process);
    }

    fn receive(&mut self, message: Json, process: &Arc<dyn ManagedProcess>) {
        let version = announced_worker_protocol_version(&message, "ready");
        let own = Json::Number(own_version());
        if let Some(version) = version.filter(|version| **version != own) {
            let details = incompatible_worker_protocol_details(Some(version), Some(&own));
            self.incompatible(details, process);
            return;
        }
        let Ok(message) = WorkerToSupervisor::parse(message) else {
            self.protocol_error("The worker sent an invalid message", process);
            return;
        };
        self.expect_message();
        if let Err(error) = self.handle(message, process) {
            self.protocol_error(&error.message, process);
        }
    }

    fn handle(
        &mut self,
        message: WorkerToSupervisor,
        process: &Arc<dyn ManagedProcess>,
    ) -> Result<(), DomainError> {
        match message {
            WorkerToSupervisor::Ready => {
                if std::mem::replace(&mut self.is_ready, true) {
                    return Err(protocol_error("The worker announced itself twice"));
                }
                match plugin_job(&self.request, &self.roots, &self.options) {
                    Some(job) => send(&**process, &start_message(job, &self.options)),
                    None => self.recorded.read(),
                }
            }
            WorkerToSupervisor::Heartbeat(_) => {}
            WorkerToSupervisor::NextRecordedSteps => {
                if !self.recorded.read_offered() {
                    let message = "The worker asked for recorded steps it was not offered";
                    return Err(protocol_error(message));
                }
            }
            WorkerToSupervisor::Progress(message) => {
                let progress = progress_from_dto(&message.progress)?;
                self.link.emit(WorkerEvent::Progress(progress));
            }
            WorkerToSupervisor::StepStarted(message) => {
                let (step, event) = step_started(&message)?;
                if let Some(partial) = &message.partial {
                    self.partials.announce(step, partial)?;
                }
                self.link.emit(event);
            }
            WorkerToSupervisor::StepsDone(message) => {
                let steps = message.steps.iter().map(step_from_dto);
                let steps: Vec<JobStep> = steps.collect::<Result<_, _>>()?;
                // Steps that are not in this batch may still write.
                for step in &steps {
                    self.partials.done(&step.step_ref);
                }
                self.link.emit(WorkerEvent::StepsDone(steps));
            }
            WorkerToSupervisor::StepsIntended(message) => {
                self.link.emit(steps_intended(&message)?);
            }
            WorkerToSupervisor::Question(message) => {
                let question = question_from_dto(&message.question)?;
                self.link.emit(WorkerEvent::Question(question));
            }
            WorkerToSupervisor::Log(message) => self.log(message),
            WorkerToSupervisor::StoreRequest(message) => {
                let plugins = self.options.plugins.as_ref();
                serve_store_request(&self.request.job, message, plugins, Arc::clone(process))?;
            }
            WorkerToSupervisor::Result(message) => {
                self.has_result = true;
                // It reports its result after every step ended and it removed its own partial file.
                self.partials.clear();
                let result = worker_result(&self.request.job, message);
                self.link.emit(WorkerEvent::Result(result));
            }
            WorkerToSupervisor::Download(message) => {
                let file = self.download.announce(message.stream)?;
                self.hand_on(file);
            }
        }
        Ok(())
    }

    fn log(&self, message: WorkerToSupervisorLog) {
        let level = log_level(message.level);
        let fields = message.fields.unwrap_or_default().into_iter();
        // The worker's fields never replace the server's own (a worker cannot forge `jobId`).
        let own = ("jobId".into(), self.job_id().as_str().into());
        let text = message.message.to_string_lossy();
        self.options
            .logger
            .log(level, &text, fields.chain([own]).collect());
        self.link.emit(WorkerEvent::Log(JobLogEntry {
            ts: self.options.clock.now(),
            level,
            message: message.message,
        }));
    }

    fn hand_on(&self, file: Option<Box<dyn IncomingStream>>) {
        if let Some(file) = file {
            self.link.emit(WorkerEvent::Download(file));
        }
    }

    /// Sends `start` with the first page of recorded steps (F-07), and the others as they are read.
    fn send_recorded(
        &mut self,
        page: Result<(Vec<WorkerRecordedStep>, bool), DomainError>,
        process: &Arc<dyn ManagedProcess>,
    ) {
        let page = match page {
            Ok(page) => page,
            Err(error) => return self.fail_job(error, process),
        };
        if self.is_started {
            let (steps, more) = page;
            let page = SupervisorToWorkerRecordedSteps { steps, more };
            send(&**process, &SupervisorToWorker::RecordedSteps(page));
        } else if let Some(plan) = &self.request.job.plan {
            self.is_started = true;
            let (request, roots) = (&self.request, &self.roots);
            let (job, contents) = plan_job(request, plan, roots, page, &self.options, &**process);
            send(&**process, &start_message(job, &self.options));
            contents.send(Arc::clone(&self.options.logger), self.job_id().clone());
        }
    }

    fn kill(&mut self, reason: WorkerExitReason, process: &Arc<dyn ManagedProcess>) {
        self.reason.get_or_insert(reason);
        process.kill(KillSignal::Kill);
    }

    fn job_field(&self) -> (&'static str, Json) {
        ("jobId", self.job_id().as_str().into())
    }

    async fn exited(self, status: ExitStatus) {
        let (roots, logger) = (&self.options.roots, &self.options.logger);
        let left_files = self.partials.remove_all(roots, logger).await;
        let ended = if self.has_result {
            WorkerExitReason::Completed
        } else {
            WorkerExitReason::Crashed
        };
        self.link.emit(WorkerEvent::Exited {
            reason: self.reason.unwrap_or(ended),
            status,
            left_files,
        });
    }
}

fn own_version() -> f64 {
    i64::try_from(WORKER_PROTOCOL_VERSION).map_or(f64::NAN, from_integer)
}

fn send(process: &dyn ManagedProcess, message: &SupervisorToWorker) {
    // A worker that is gone reads nothing more; its exit follows.
    process.send(message.to_json_text());
}

pub(super) fn protocol_error(message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::ProtocolError, message)
}

async fn until(deadline: Option<Instant>) {
    match deadline {
        Some(deadline) => sleep_until(deadline).await,
        None => std::future::pending().await,
    }
}
