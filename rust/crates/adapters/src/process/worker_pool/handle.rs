//! No counterpart: how the pool's callers reach the task that supervises a worker. In TypeScript the
//! supervised worker is itself the handle.

use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::JobAnswer;
use fdash_application::ports::{
    StartedWorker, WaitingLines, WorkerEvent, WorkerHandle, WorkerLogLine,
};
use tokio::sync::mpsc::{self, UnboundedReceiver, UnboundedSender};
use tokio::time::timeout;

use super::stop::{KILLED_GRACE, RESTART_GRACE};

#[derive(Debug)]
pub(super) enum Command {
    Cancel { reason: String },
    Answer(JobAnswer),
    IntentsRecorded { batch: u64 },
    Stop,
    Kill,
}

/// The task's ends. It drops them when it has sent `Exited`.
#[derive(Debug)]
pub(super) struct WorkerLink {
    pub commands: UnboundedReceiver<Command>,
    pub events: UnboundedSender<WorkerEvent>,
    lines: WaitingLines,
}

impl WorkerLink {
    /// Sends an event; a caller that dropped its receiver misses it.
    pub(super) fn emit(&self, event: WorkerEvent) {
        drop(self.events.send(event));
    }

    pub(super) fn log(&self, line: WorkerLogLine) {
        if self.lines.push(line) {
            self.emit(WorkerEvent::Log(self.lines.clone()));
        }
    }

    /// The next command. Never returns once the caller has dropped its handle.
    pub(super) async fn command(commands: &mut UnboundedReceiver<Command>) -> Command {
        match commands.recv().await {
            Some(command) => command,
            None => std::future::pending().await,
        }
    }
}

pub(super) fn worker_channel() -> (StartedWorker, WorkerLink) {
    let (send_command, commands) = mpsc::unbounded_channel();
    let (send_event, events) = mpsc::unbounded_channel();
    let started = StartedWorker {
        handle: Arc::new(Handle(send_command)),
        events,
    };
    let link = WorkerLink {
        commands,
        events: send_event,
        lines: WaitingLines::default(),
    };
    (started, link)
}

#[derive(Debug)]
struct Handle(UnboundedSender<Command>);

impl Handle {
    /// A worker that has ended takes no commands.
    fn send(&self, command: Command) {
        drop(self.0.send(command));
    }
}

#[async_trait]
impl WorkerHandle for Handle {
    fn cancel(&self, reason: &str) {
        let reason = reason.to_owned();
        self.send(Command::Cancel { reason });
    }

    fn answer(&self, answer: JobAnswer) {
        self.send(Command::Answer(answer));
    }

    fn intents_recorded(&self, batch: u64) {
        self.send(Command::IntentsRecorded { batch });
    }

    async fn stop(&self) -> bool {
        self.send(Command::Stop);
        let limit = RESTART_GRACE + KILLED_GRACE;
        timeout(limit, self.0.closed()).await.is_ok()
    }

    async fn kill(&self) {
        self.send(Command::Kill);
        self.0.closed().await;
    }
}
