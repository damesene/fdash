//! Counterpart of `#send` in `packages/job-runtime/src/worker-runtime.ts`.

use std::sync::{Arc, Mutex, PoisonError};

use fdash_application::ports::MessageTransport;
use fdash_contracts::{
    JsonObject, Wire as _, WorkerToSupervisor, WorkerToSupervisorLog, WorkerToSupervisorLogLevel,
    WorkerToSupervisorResult,
};

/// The messages to the supervisor. Threads send in turn, and nothing follows the result.
#[derive(Debug)]
pub struct Outbox {
    link: Arc<dyn MessageTransport>,
    ended: Mutex<bool>,
}

impl Outbox {
    pub(super) fn new(link: Arc<dyn MessageTransport>) -> Self {
        let ended = Mutex::default();
        Self { link, ended }
    }

    /// Sends a message. On a closed link it is lost: the job is about to be cancelled.
    pub fn send(&self, message: &WorkerToSupervisor) {
        self.send_text(message.to_json_text(), false);
    }

    /// Sends the last message of this worker.
    pub(super) fn send_result(&self, result: WorkerToSupervisorResult) {
        let message = WorkerToSupervisor::Result(result);
        self.send_text(message.to_json_text(), true);
    }

    fn send_text(&self, message: String, is_last: bool) {
        let mut ended = self.ended.lock().unwrap_or_else(PoisonError::into_inner);
        if !*ended {
            self.link.send(message);
            *ended = is_last;
        }
    }

    pub fn log(
        &self,
        level: WorkerToSupervisorLogLevel,
        message: &str,
        fields: Option<JsonObject>,
    ) {
        self.send(&WorkerToSupervisor::Log(WorkerToSupervisorLog {
            level,
            message: message.into(),
            fields,
        }));
    }
}
