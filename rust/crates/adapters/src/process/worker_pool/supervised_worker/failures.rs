//! Counterpart of `packages/adapters-node/src/process/supervised-worker.ts`: the failures of a job
//! that the server itself finds, not its worker.

use std::sync::Arc;

use fdash_application::ports::{
    KillSignal, LogLevel, ManagedProcess, WorkerEvent, WorkerExitReason, WorkerResult,
};
use fdash_contracts::{Wire as _, WorkerJob};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::JsonObject;

use super::SupervisedWorker;
use crate::process::link_writer::is_too_long;
use crate::process::worker_pool::start_job::start_message;

impl SupervisedWorker {
    /// Sends the worker its job. One that no message can carry fails here, before anything of it is done.
    pub(super) fn start(&mut self, job: WorkerJob, process: &Arc<dyn ManagedProcess>) -> bool {
        let start = start_message(job, &self.options).to_json_text();
        let fits = !is_too_long(&start);
        if fits {
            // A worker that is gone reads nothing more; its exit follows.
            process.send(start);
        } else {
            let message = "The job is too large; run it in smaller parts";
            let error = DomainError::new(DomainErrorCode::Unsupported, message);
            self.fail_job(error, process);
        }
        fits
    }

    /// The job cannot go on for a reason of the server (its recorded steps cannot be read).
    pub(super) fn fail_job(&mut self, error: DomainError, process: &Arc<dyn ManagedProcess>) {
        let fields = [self.job_field(), ("code", error.code.as_str().into())];
        let message = "The worker's job cannot continue";
        self.options.logger.error(message, fields);
        self.report_failure(error);
        process.kill(KillSignal::Kill);
    }

    /// A worker of another protocol version (G19): the job fails as incompatible instead of showing a
    /// generic protocol error, and the worker is killed before it gets a job it cannot read.
    pub(super) fn incompatible(&mut self, details: JsonObject, process: &Arc<dyn ManagedProcess>) {
        let fields = [("jobId".into(), self.job_id().as_str().into())];
        let fields = fields.into_iter().chain(details.clone()).collect();
        let message = "The worker speaks another protocol version";
        let level = LogLevel::Error;
        self.options.logger.log(level, message, fields);
        self.report_failure(DomainError {
            details: Some(details),
            ..DomainError::new(DomainErrorCode::Unsupported, "Incompatible worker protocol")
        });
        self.kill(WorkerExitReason::ProtocolError, process);
    }

    fn report_failure(&mut self, error: DomainError) {
        self.has_result = true;
        self.link.emit(WorkerEvent::Result(WorkerResult::Failed {
            result: None,
            error: Some(error),
        }));
    }

    pub(super) fn protocol_error(&mut self, message: &str, process: &Arc<dyn ManagedProcess>) {
        self.options.logger.error(message, [self.job_field()]);
        self.kill(WorkerExitReason::ProtocolError, process);
    }
}
