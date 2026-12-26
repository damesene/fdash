//! Workers played by the test.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode, Job, JobId};
use futures_util::FutureExt as _;
use futures_util::future::{BoxFuture, pending, ready};
use tokio::sync::mpsc;

use super::Recording;
use super::recording::lock;
use super::tasks::others_first;
use crate::JobAnswer;
use crate::ports::{
    ExitStatus, JobSearch, LeftFiles, OrphanCleanup, StartedWorker, WaitingLines, WorkerEvent,
    WorkerExitReason, WorkerHandle, WorkerLogLine, WorkerPool, WorkerStartRequest,
};

/// A worker started by [`FakeWorkerPool`]; the test drives it by emitting events.
#[derive(Debug)]
pub struct FakeWorker {
    pub request: WorkerStartRequest,
    pub cancel_reasons: Recording<String>,
    pub answers: Recording<JobAnswer>,
    /// With whether they were stored.
    pub recorded_batches: Recording<(u64, bool)>,
    /// What the worker still reports when it is stopped, before it exits. It waits until its begun steps
    /// are recorded, and is killed when they are not.
    pub last_events: Recording<WorkerEvent>,
    /// Set while it hangs in the kernel: it is still there after it was killed.
    pub stuck: AtomicBool,
    lines: WaitingLines,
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

    /// Says a line of the job's log.
    pub fn log(&self, line: WorkerLogLine) {
        if self.lines.push(line) {
            self.emit(WorkerEvent::Log(self.lines.clone()));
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

    /// Whether the steps of `batch` are stored within the time a real worker has for its end.
    async fn is_answered(&self, batch: Option<u64>) -> bool {
        let Some(batch) = batch else { return true };
        for _ in 0..100 {
            if self
                .recorded_batches
                .all()
                .iter()
                .any(|(answered, _)| *answered == batch)
            {
                return true;
            }
            others_first().await;
        }
        false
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

    fn intents_recorded(&self, batch: u64, stored: bool) {
        self.recorded_batches.push((batch, stored));
    }

    async fn stop(&self) -> bool {
        self.stopped.store(true, Ordering::SeqCst);
        if self.stuck.load(Ordering::SeqCst) {
            return false;
        }
        for event in self.last_events.take() {
            let batch = match &event {
                WorkerEvent::StepsIntended { batch, .. } => Some(*batch),
                _ => None,
            };
            self.emit(event);
            if !self.is_answered(batch).await {
                self.kill().await;
                return true;
            }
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

/// How the searches for temporary files end.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum FakeSearch {
    #[default]
    Complete,
    /// Without having looked everywhere.
    CutOff,
    /// Not in this run.
    Endless,
}

impl FakeSearch {
    fn end(self) -> BoxFuture<'static, bool> {
        match self {
            Self::Complete => ready(true).boxed(),
            Self::CutOff => ready(false).boxed(),
            Self::Endless => pending().boxed(),
        }
    }
}

/// Starts fake workers instead of processes.
#[derive(Debug, Default)]
pub struct FakeWorkerPool {
    pub workers: Recording<Arc<FakeWorker>>,
    pub orphan_cleanups: Recording<Vec<Job>>,
    /// What `search_again` was asked.
    pub second_searches: Recording<Vec<Job>>,
    pub searches_end: Mutex<FakeSearch>,
    /// Jobs whose folders do not answer a second search.
    pub unreachable: Recording<JobId>,
    pub left_cleanups: Recording<Vec<LeftFiles>>,
    /// Set while the disk still hangs, so that `remove_left_files` does not succeed.
    pub disk_hangs: AtomicBool,
    /// Set to let the next start fail.
    pub fail_next_start: AtomicBool,
}

impl FakeWorkerPool {
    pub fn end_searches(&self, how: FakeSearch) {
        *lock(&self.searches_end) = how;
    }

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
            lines: WaitingLines::default(),
            stopped: AtomicBool::default(),
            killed: AtomicBool::default(),
            events: Mutex::new(Some(sender)),
        });
        self.workers.push(Arc::clone(&worker));
        let handle = worker;
        Ok(StartedWorker { handle, events })
    }

    async fn cleanup_orphans(&self, jobs: &[Job]) -> OrphanCleanup {
        self.orphan_cleanups.push(jobs.to_vec());
        let searched = lock(&self.searches_end).end();
        OrphanCleanup { searched }
    }

    /// A search of its own for each job.
    fn search_again(&self, jobs: &[Job]) -> Vec<JobSearch> {
        self.second_searches.push(jobs.to_vec());
        let end = *lock(&self.searches_end);
        let unreachable = self.unreachable.all();
        let search = |job: &Job| {
            let is_unreachable = unreachable.contains(&job.id);
            JobSearch {
                job_ids: vec![job.id.clone()],
                searched: if is_unreachable {
                    FakeSearch::Endless
                } else {
                    end
                }
                .end(),
            }
        };
        jobs.iter().map(search).collect()
    }

    fn remove_left_files(&self, left: &[LeftFiles]) -> BoxFuture<'static, bool> {
        self.left_cleanups.push(left.to_vec());
        ready(!self.disk_hangs.load(Ordering::SeqCst)).boxed()
    }
}
