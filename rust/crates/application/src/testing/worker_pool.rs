//! Counterpart of `FakeWorker` and `FakeWorkerPool` in `fake-job-control.ts`.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode, Job, JobId};
use tokio::sync::mpsc;

use super::Recording;
use super::recording::lock;
use crate::JobAnswer;
use crate::ports::{
    ExitStatus, LeftFiles, StartedWorker, WorkerEvent, WorkerExitReason, WorkerHandle, WorkerPool,
    WorkerStartRequest,
};

/// A worker started by [`FakeWorkerPool`]; the test drives it by emitting events.
#[derive(Debug)]
pub struct FakeWorker {
    pub request: WorkerStartRequest,
    pub cancel_reasons: Recording<String>,
    pub answers: Recording<JobAnswer>,
    pub recorded_batches: Recording<u64>,
    /// What the worker still reports when it is stopped, before it exits.
    pub last_events: Recording<WorkerEvent>,
    /// Set while it hangs in the kernel: it is still there after it was killed.
    pub stuck: AtomicBool,
    stopped: AtomicBool,
    killed: AtomicBool,
    events: Mutex<Option<mpsc::UnboundedSender<WorkerEvent>>>,
}

impl FakeWorker {
    /// Reports an event; nothing comes after `Exited`.
    pub fn emit(&self, event: WorkerEvent) {
        let mut events = lock(&self.events);
        let is_last = matches!(event, WorkerEvent::Exited { .. });
        if let Some(sender) = events.as_ref() {
            // A coordinator that no longer listens does not matter to a worker.
            drop(sender.send(event));
        }
        if is_last {
            *events = None;
        }
    }

    /// Ends the worker without files left.
    pub fn exit(&self, reason: WorkerExitReason, status: ExitStatus) {
        self.emit(WorkerEvent::Exited {
            reason,
            status,
            left_files: Vec::new(),
        });
    }

    pub fn is_stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }

    pub fn is_killed(&self) -> bool {
        self.killed.load(Ordering::SeqCst)
    }
}

#[async_trait]
impl WorkerHandle for FakeWorker {
    fn cancel(&self, reason: &str) {
        self.cancel_reasons.push(reason.to_owned());
    }

    fn answer(&self, answer: JobAnswer) {
        self.answers.push(answer);
    }

    fn intents_recorded(&self, batch: u64) {
        self.recorded_batches.push(batch);
    }

    async fn stop(&self) -> bool {
        self.stopped.store(true, Ordering::SeqCst);
        if self.stuck.load(Ordering::SeqCst) {
            return false;
        }
        for event in self.last_events.take() {
            self.emit(event);
        }
        self.exit(WorkerExitReason::Completed, ExitStatus::Code(0));
        true
    }

    async fn kill(&self) {
        self.killed.store(true, Ordering::SeqCst);
        let status = ExitStatus::Signal("SIGKILL".to_owned());
        self.exit(WorkerExitReason::Crashed, status);
    }
}

/// Starts fake workers instead of processes.
#[derive(Debug, Default)]
pub struct FakeWorkerPool {
    pub workers: Recording<Arc<FakeWorker>>,
    pub orphan_cleanups: Recording<Vec<Job>>,
    pub left_cleanups: Recording<Vec<LeftFiles>>,
    /// Set while the disk still hangs, so that `remove_left_files` does not succeed.
    pub disk_hangs: AtomicBool,
    /// Set to let the next start fail.
    pub fail_next_start: AtomicBool,
}

impl FakeWorkerPool {
    /// The first worker started for the job.
    pub fn worker_for(&self, job_id: &JobId) -> Option<Arc<FakeWorker>> {
        let mut workers = self.workers.all().into_iter();
        workers.find(|worker| worker.request.job.id == *job_id)
    }
}

#[async_trait]
impl WorkerPool for FakeWorkerPool {
    fn start(&self, request: WorkerStartRequest) -> Result<StartedWorker, DomainError> {
        if self.fail_next_start.swap(false, Ordering::SeqCst) {
            let message = "Simulated spawn failure";
            return Err(DomainError::new(DomainErrorCode::IoError, message));
        }
        let (sender, events) = mpsc::unbounded_channel();
        let worker = Arc::new(FakeWorker {
            request,
            cancel_reasons: Recording::default(),
            answers: Recording::default(),
            recorded_batches: Recording::default(),
            last_events: Recording::default(),
            stuck: AtomicBool::default(),
            stopped: AtomicBool::default(),
            killed: AtomicBool::default(),
            events: Mutex::new(Some(sender)),
        });
        self.workers.push(Arc::clone(&worker));
        let handle = worker;
        Ok(StartedWorker { handle, events })
    }

    async fn cleanup_orphans(&self, jobs: &[Job]) {
        self.orphan_cleanups.push(jobs.to_vec());
    }

    async fn remove_left_files(&self, left: &[LeftFiles]) -> bool {
        self.left_cleanups.push(left.to_vec());
        !self.disk_hangs.load(Ordering::SeqCst)
    }
}
