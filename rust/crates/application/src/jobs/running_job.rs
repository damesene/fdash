//! Counterpart of `packages/application/src/jobs/running-job.ts`: what a job's worker reports.

use std::future::poll_fn;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::task::{Context, Poll};

use fdash_domain::{DomainError, Job, JobId, JobStatus, JobStep, VfsPath};
use futures_util::FutureExt as _;
use futures_util::future::BoxFuture;
use tokio::sync::mpsc::UnboundedReceiver;

use super::coordination::Coordination;
use super::job_rules::{Slot, WorkerExit, outcome_of, settle};
use super::plugin_steps::with_output;
use crate::ports::{
    ExitStatus, LeftFiles, WorkerEvent, WorkerExitReason, WorkerHandle, WorkerResult, error_field,
};
use crate::{CoreEvent, JobQuestion};

/// A job the coordinator runs: its slot, its worker and what the worker reported so far.
pub(super) struct RunningJob {
    pub(super) job: Job,
    pub(super) slot: Slot,
    /// Absent until its worker has started.
    pub(super) worker: Option<Worker>,
    pub(super) question: Option<JobQuestion>,
    pub(super) result: Option<WorkerResult>,
}

#[derive(Clone)]
pub(super) struct Worker {
    pub(super) handle: Arc<dyn WorkerHandle>,
    pub(super) events: Arc<WorkerEvents>,
}

/// What a worker reported and no turn has handled yet. An event leaves it only in a turn, so a restart
/// that stops the worker finds every one that is left.
pub(super) struct WorkerEvents(Mutex<Unhandled>);

struct Unhandled {
    receiver: UnboundedReceiver<WorkerEvent>,
    next: Option<WorkerEvent>,
}

impl WorkerEvents {
    pub(super) fn new(receiver: UnboundedReceiver<WorkerEvent>) -> Self {
        let next = None;
        Self(Mutex::new(Unhandled { receiver, next }))
    }

    /// Returns when there is an event, or none will come any more.
    async fn wait(&self) {
        poll_fn(|context| self.poll_wait(context)).await;
    }

    fn poll_wait(&self, context: &mut Context<'_>) -> Poll<()> {
        let mut unhandled = self.lock();
        if unhandled.next.is_none() {
            match unhandled.receiver.poll_recv(context) {
                Poll::Ready(event) => unhandled.next = event,
                Poll::Pending => return Poll::Pending,
            }
        }
        Poll::Ready(())
    }

    pub(super) fn take(&self) -> Option<WorkerEvent> {
        let mut unhandled = self.lock();
        let next = unhandled.next.take();
        next.or_else(|| unhandled.receiver.try_recv().ok())
    }

    fn lock(&self) -> MutexGuard<'_, Unhandled> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Coordination {
    /// Handles the events of a job's worker, each in a turn, until the worker has exited or the job
    /// was taken from it (a restart).
    ///
    /// Boxed here, because handling an exit starts the next job, which listens again.
    pub(super) fn listen(
        self: Arc<Self>,
        id: JobId,
        events: Arc<WorkerEvents>,
    ) -> BoxFuture<'static, ()> {
        async move { self.handle_events(&id, &events).await }.boxed()
    }

    async fn handle_events(self: &Arc<Self>, id: &JobId, events: &Arc<WorkerEvents>) {
        loop {
            events.wait().await;
            let turn = self.turn().await;
            if !self.runs_with(id, events) {
                return;
            }
            // The pool promises an exit; without one the job would run for ever.
            let event = events.take().unwrap_or(WorkerEvent::Exited {
                reason: WorkerExitReason::Crashed,
                status: ExitStatus::Unknown,
                left_files: Vec::new(),
            });
            self.apply(id, event).await;
            drop(turn);
        }
    }

    fn runs_with(&self, id: &JobId, events: &Arc<WorkerEvents>) -> bool {
        let state = self.state();
        let worker = state.running(id).and_then(|job| job.worker.as_ref());
        worker.is_some_and(|worker| Arc::ptr_eq(&worker.events, events))
    }

    async fn apply(self: &Arc<Self>, id: &JobId, event: WorkerEvent) {
        match event {
            WorkerEvent::Progress(progress) => {
                let job = self.state().running_mut(id).map(|running| {
                    running.job.progress = progress;
                    running.job.clone()
                });
                if let Some(job) = job {
                    self.publish_progress(&job);
                }
            }
            WorkerEvent::StepStarted { .. } => {}
            WorkerEvent::StepsDone(steps) => self.record_steps(id, &steps).await,
            WorkerEvent::StepsIntended { batch, steps } => {
                // The job goes on without them: they only matter to a later resume, which then fails
                // instead of guessing.
                if let Err(error) = self.deps.jobs.save_intents(id, &steps).await {
                    self.log_lost("Cannot record job steps", id, &error);
                }
                if let Some(worker) = self.worker_of(id) {
                    worker.intents_recorded(batch);
                }
            }
            WorkerEvent::Log(entry) => {
                if self.deps.jobs.append_logs(id, &[entry]).await.is_err() {
                    let fields = [("jobId", id.as_str().into())];
                    let message = "Cannot record a job log line";
                    self.deps.logger.warn(message, fields);
                }
            }
            WorkerEvent::Question(question) => self.ask(id, question).await,
            WorkerEvent::Result(result) => {
                if let Some(running) = self.state().running_mut(id) {
                    running.result = Some(result);
                }
            }
            WorkerEvent::Download(stream) => self.offer_file(id, stream),
            WorkerEvent::Exited {
                reason,
                status,
                left_files,
            } => {
                self.remember_left_files(id, left_files).await;
                self.finish(id, &WorkerExit { reason, status }).await;
                self.pump().await;
            }
        }
    }

    fn worker_of(&self, id: &JobId) -> Option<Arc<dyn WorkerHandle>> {
        let state = self.state();
        let worker = state.running(id)?.worker.as_ref()?;
        Some(Arc::clone(&worker.handle))
    }

    /// The worker waits for an answer whether or not the status is saved (R-B3): an unsaved
    /// `WaitingInput` is kept in memory and published like any other unsaved status, so the question
    /// reaches the user and the answer (which saves `Running`) lets the job go on.
    async fn ask(&self, id: &JobId, question: JobQuestion) {
        let running = self.state().running(id).map(|running| running.job.clone());
        let Some(job) = running.filter(|job| job.status == JobStatus::Running) else {
            return;
        };
        let to = JobStatus::WaitingInput;
        let next = match settle(&job, to, self.deps.clock.now(), None) {
            Ok(next) => next,
            Err(error) => return self.log_bad_status(&job, to, &error),
        };
        if self.save(&next).await.is_err() {
            self.publish_job(&next);
        }
        let owner_id = next.owner_id.clone();
        if let Some(running) = self.state().running_mut(id) {
            running.job = next;
            running.question = Some(question.clone());
        }
        self.publish(CoreEvent::JobQuestion {
            job_id: id.clone(),
            owner_id,
            question,
        });
    }

    pub(super) async fn record_steps(&self, id: &JobId, steps: &[JobStep]) {
        if let Err(error) = self.deps.jobs.save_steps(id, steps).await {
            self.log_lost("Cannot record job steps", id, &error);
        }
    }

    /// Temporary files the worker could not remove are removed at the next start.
    pub(super) async fn remember_left_files(&self, id: &JobId, files: Vec<VfsPath>) {
        if files.is_empty() {
            return;
        }
        let job_id = id.clone();
        let left = LeftFiles { job_id, files };
        if let Err(error) = self.deps.jobs.save_left_files(&left).await {
            self.log_lost("Cannot record left files", id, &error);
        }
    }

    fn log_lost(&self, message: &str, id: &JobId, error: &DomainError) {
        let fields = [("jobId", id.as_str().into()), ("error", error_field(error))];
        self.deps.logger.error(message, fields);
    }

    /// Settles a job whose worker exited: the outcome follows from its result and the exit, and a
    /// plugin task's output is completed by its plugin first.
    async fn finish(&self, id: &JobId, exit: &WorkerExit) {
        let running = {
            let mut state = self.state();
            let at = state
                .running
                .iter()
                .position(|running| running.job.id == *id);
            at.map(|at| state.running.remove(at))
        };
        let Some(RunningJob { job, result, .. }) = running else {
            return;
        };
        let (to, error) = outcome_of(job.status, result.as_ref(), exit);
        let (result, output) = match result {
            Some(WorkerResult::Succeeded {
                result,
                plugin_output,
            }) => (result, plugin_output),
            Some(WorkerResult::Failed { result, .. } | WorkerResult::Cancelled { result }) => {
                (result, None)
            }
            None => (None, None),
        };
        let mut finished = Job {
            result: result.or_else(|| job.result.clone()),
            ..job
        };
        let (mut to, mut error) = (to, error);
        if let (JobStatus::Succeeded, Some(output), Some(plugins)) =
            (to, output, &self.deps.plugin_tasks)
        {
            match plugins.complete(&finished, output).await {
                Ok(completed) => finished.result = Some(with_output(finished.result, completed)),
                Err(problem) => (to, error) = (JobStatus::Failed, Some(problem)),
            }
        }
        if let Some(ended) = self.settle_and_remember(&finished, to, error).await {
            self.ended(&ended);
        }
    }
}
