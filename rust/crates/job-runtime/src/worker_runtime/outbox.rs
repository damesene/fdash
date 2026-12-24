//! Counterpart of `#send` in `packages/job-runtime/src/worker-runtime.ts`.

use std::sync::{Arc, Mutex, PoisonError};

use fdash_application::ports::MessageTransport;
use fdash_contracts::{
    JsonObject, Wire as _, WorkerToSupervisor, WorkerToSupervisorLog, WorkerToSupervisorLogLevel,
    WorkerToSupervisorResult,
};

/// Most bytes that wait to be written when a log line is added.
const MOST_WAITING_BYTES: usize = 1 << 20;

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
        // A plugin that logs faster than the server reads is slowed down; the lines would fill the worker's memory.
        let is_behind = matches!(message, WorkerToSupervisor::Log(_))
            && self.link.waiting_bytes() > MOST_WAITING_BYTES;
        if is_behind || comes_before_the_disk(message) {
            let _closed = self.link.wait_until_sent();
        }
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

/// Whether the supervisor must get the message even if the worker is killed as soon as it goes on. What a
/// later attempt or the clean-up relies on is on its way before the disk changes: a partial file nobody
/// has heard of stays for good, and a step nobody has heard of is judged as if it had never begun.
///
/// For the steps about to begin the job also waits until they are stored, but a cancelled job stops
/// waiting and still finishes the files it has copied.
///
/// The others are safe without it. Ended steps go before the next ones that begin, on the same link; one
/// whose report is lost is a step that began, and a later attempt looks at its files again. Questions and
/// requests to the store wait for their answers. The result is written before the process ends. The rest
/// only informs.
fn comes_before_the_disk(message: &WorkerToSupervisor) -> bool {
    match message {
        WorkerToSupervisor::StepStarted(step) => step.partial.is_some(),
        WorkerToSupervisor::StepsIntended(_) => true,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use fdash_application::ports::{MessageTransport, OutgoingStream};
    use fdash_contracts::{
        WorkerToSupervisor, WorkerToSupervisorLogLevel, WorkerToSupervisorStepStarted,
        WorkerToSupervisorStepsIntended,
    };
    use fdash_core_api::wire::to_path_dto;
    use fdash_domain::{RootId, VfsPath};

    use super::{MOST_WAITING_BYTES, Outbox};

    /// Its thread that writes gets no time until somebody waits for it.
    #[derive(Debug, Default)]
    struct HeldLink {
        queued: Mutex<Vec<String>>,
        written: Mutex<Vec<String>>,
    }

    impl MessageTransport for HeldLink {
        fn send(&self, message: String) -> bool {
            self.queued.lock().unwrap().push(message);
            true
        }

        fn waiting_bytes(&self) -> usize {
            self.queued.lock().unwrap().iter().map(String::len).sum()
        }

        fn wait_until_sent(&self) -> bool {
            let mut queued = self.queued.lock().unwrap();
            self.written.lock().unwrap().append(&mut queued);
            true
        }

        fn open_stream(&self) -> Box<dyn OutgoingStream> {
            panic!("No message needs a stream")
        }

        fn close(&self) {}
    }

    #[test]
    fn what_a_later_attempt_relies_on_is_written_before_the_job_goes_on() {
        let link = Arc::new(HeldLink::default());
        let outbox = Outbox::new(Arc::clone(&link) as _);
        let root = VfsPath::root(RootId::parse("media").unwrap());
        let step = |partial| {
            WorkerToSupervisor::StepStarted(WorkerToSupervisorStepStarted {
                r#ref: "0:".into(),
                current: None,
                partial,
            })
        };
        outbox.send(&step(None));
        assert_eq!(link.written.lock().unwrap().len(), 0);
        outbox.send(&step(Some(to_path_dto(&root))));
        assert_eq!(link.written.lock().unwrap().len(), 2);
        outbox.send(&WorkerToSupervisor::StepsIntended(
            WorkerToSupervisorStepsIntended {
                batch: 1,
                steps: Vec::new(),
            },
        ));
        assert_eq!(link.written.lock().unwrap().len(), 3);
    }

    #[test]
    fn log_lines_wait_when_the_server_does_not_read_as_fast_as_they_come() {
        let link = Arc::new(HeldLink::default());
        let outbox = Outbox::new(Arc::clone(&link) as _);
        let half = "a".repeat(MOST_WAITING_BYTES / 2);
        outbox.log(WorkerToSupervisorLogLevel::Info, &half, None);
        assert_eq!(link.written.lock().unwrap().len(), 0);
        outbox.log(WorkerToSupervisorLogLevel::Info, &half, None);
        assert_eq!(link.written.lock().unwrap().len(), 2);
    }
}
