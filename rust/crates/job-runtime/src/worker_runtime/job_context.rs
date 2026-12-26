//! What a job has of its worker: its reports, its questions and its streams.

use std::sync::Arc;

use fdash_application::ports::{
    CancelSignal, CancelSource, Clock, IncomingStream, MessageTransport, OutgoingStream,
};
use fdash_application::{Answer, Question};
use fdash_contracts::{
    JsonObject, SupervisorToWorkerStoreResult, WorkerToSupervisor, WorkerToSupervisorDownload,
    WorkerToSupervisorLogLevel, WorkerToSupervisorProgress, WorkerToSupervisorResult,
    WorkerToSupervisorStepStarted,
};
use fdash_core_api::wire::{progress_to_dto, to_path_dto};
use fdash_domain::{IntendedStep, JobFolder, JobProgress, JobStep, StepRef, VfsPath};

use super::outbox::Outbox;
use super::pending_questions::PendingQuestions;
use super::replies::Replies;
use super::step_reports::StepReports;
use super::stream_claims::StreamClaims;
use crate::executor::{ConflictAnswer, ExecutionReporter, WhenCancelled};

/// What a job has of its worker. The threads of the job use it, the thread that reads messages feeds it.
#[derive(Debug)]
pub struct JobContext {
    link: Arc<dyn MessageTransport>,
    clock: Arc<dyn Clock>,
    outbox: Arc<Outbox>,
    cancel: CancelSource,
    signal: CancelSignal,
    pub(super) steps: StepReports,
    pub(super) questions: PendingQuestions,
    store: Replies<SupervisorToWorkerStoreResult>,
    pub(super) streams: StreamClaims,
}

impl JobContext {
    pub(super) fn new(link: Arc<dyn MessageTransport>, clock: Arc<dyn Clock>) -> Self {
        let outbox = Arc::new(Outbox::new(Arc::clone(&link)));
        let cancel = CancelSource::new();
        Self {
            signal: cancel.signal(),
            cancel,
            steps: StepReports::new(Arc::clone(&outbox)),
            questions: PendingQuestions::new(Arc::clone(&outbox)),
            store: Replies::default(),
            streams: StreamClaims::default(),
            outbox,
            clock,
            link,
        }
    }

    pub fn clock(&self) -> &dyn Clock {
        &*self.clock
    }

    pub fn outbox(&self) -> &Outbox {
        &self.outbox
    }

    /// Tells the job to stop.
    pub fn signal(&self) -> &CancelSignal {
        &self.signal
    }

    /// Asks the user and waits; `None` when the job is cancelled meanwhile.
    pub fn ask(&self, question: Question) -> Option<Answer> {
        // Steps done so far are saved before the job waits for the user.
        self.steps.flush();
        self.questions.ask(question)
    }

    /// The requests of a plugin task to the store of the server, matched with their answers.
    pub fn store(&self) -> &Replies<SupervisorToWorkerStoreResult> {
        &self.store
    }

    /// Opens the stream of a download's file to the supervisor and announces it.
    pub fn open_download(&self) -> Box<dyn OutgoingStream> {
        let stream = self.link.open_stream();
        let message = WorkerToSupervisorDownload {
            stream: stream.id().into(),
        };
        self.outbox.send(&WorkerToSupervisor::Download(message));
        stream
    }

    /// Claims a binary stream of the supervisor and waits for it; `None` when the link is gone.
    pub fn take_stream(&self, id: u64) -> Option<Box<dyn IncomingStream>> {
        self.streams.take(id)
    }

    /// Sends the ended steps that still wait.
    pub(super) fn flush_steps(&self) {
        self.steps.flush();
    }

    /// Sends the last message and closes the link, which ends the worker.
    pub(super) fn end_with(&self, result: WorkerToSupervisorResult) {
        self.outbox.send_result(result);
        self.link.close();
    }

    /// Tells the job to stop, and ends every waiting that it needs no more.
    pub(super) fn cancel(&self) {
        self.cancel.cancel();
        self.steps.cancel();
        self.questions.cancel_all();
    }
}

impl ExecutionReporter for JobContext {
    fn progress(&self, progress: &JobProgress) {
        let progress = progress_to_dto(progress);
        let message = WorkerToSupervisorProgress { progress };
        self.outbox.send(&WorkerToSupervisor::Progress(message));
    }

    fn step_started(
        &self,
        step_ref: &StepRef,
        current: Option<&VfsPath>,
        partial: Option<&VfsPath>,
    ) {
        let message = WorkerToSupervisorStepStarted {
            r#ref: step_ref.as_str().into(),
            current: current.map(to_path_dto),
            partial: partial.map(to_path_dto),
        };
        self.outbox.send(&WorkerToSupervisor::StepStarted(message));
    }

    fn step_done(&self, step: &JobStep) {
        self.steps.ended(step);
    }

    fn folder_changed(&self, folder: &JobFolder) {
        self.steps.folder_changed(folder);
    }

    fn steps_intended(&self, steps: &[IntendedStep], when_cancelled: WhenCancelled) -> bool {
        self.steps.intended(steps, when_cancelled)
    }

    fn ask(&self, question: Question) -> Option<ConflictAnswer> {
        match JobContext::ask(self, question)? {
            Answer::Conflict {
                resolution,
                apply_to_all,
            } => Some(ConflictAnswer {
                resolution,
                apply_to_all,
            }),
            Answer::Choice(_) => None,
        }
    }

    fn warn(&self, message: &str, fields: Option<JsonObject>) {
        let level = WorkerToSupervisorLogLevel::Warn;
        self.outbox.log(level, message, fields);
    }
}
