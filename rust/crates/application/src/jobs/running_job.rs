//! A job that runs, and what is done with each report of its worker.

use std::sync::Arc;

use fdash_domain::{DomainError, IntendedStep, Job, JobFolder, JobId, JobStatus, JobStep, VfsPath};
use futures_util::FutureExt as _;
use futures_util::future::BoxFuture;

use super::coordination::Coordination;
use super::job_rules::{Slot, WorkerExit, outcome_of, settle};
use super::plugin_steps::with_output;
use super::worker_events::WorkerEvents;
use crate::ports::{
    ExitStatus, LeftFiles, WorkerEvent, WorkerExitReason, WorkerHandle, WorkerLogLine,
    WorkerResult, error_field,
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

impl Coordination {
    /// Handles the events of a job's worker, each in a turn, until the worker has exited or the job
    /// is stopped for a restart, which handles the last ones itself.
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
            WorkerEvent::FoldersChanged(folders) => self.record_folders(id, &folders).await,
            WorkerEvent::StepsIntended { batch, steps } => {
                if let Some(worker) = self.worker_of(id) {
                    self.record_intents(id, &*worker, batch, &steps).await;
                }
            }
            WorkerEvent::Log(lines) => self.record_lines(id, lines.take()).await,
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

    /// Stores log lines, together because each time costs a write to the disk, and says them in the server's log.
    /// They count in the memory of the worker's link until they are stored.
    pub(super) async fn record_lines(&self, id: &JobId, lines: Vec<WorkerLogLine>) {
        let mut entries = Vec::with_capacity(lines.len());
        let mut held = Vec::with_capacity(lines.len());
        for line in lines {
            // The worker's fields never replace the server's own (a worker cannot forge `jobId`).
            let own = ("jobId".into(), id.as_str().into());
            let fields = line.fields.into_iter().chain([own]).collect();
            let text = line.entry.message.to_string_lossy();
            self.deps.logger.log(line.entry.level, &text, fields);
            entries.push(line.entry);
            held.push(line.held);
        }
        if self.deps.jobs.append_logs(id, &entries).await.is_err() {
            let fields = [("jobId", id.as_str().into())];
            let message = "Cannot record job log lines";
            self.deps.logger.warn(message, fields);
        }
        drop(held);
    }

    pub(super) async fn record_steps(&self, id: &JobId, steps: &[JobStep]) {
        if let Err(error) = self.deps.jobs.save_steps(id, steps).await {
            self.log_lost("Cannot record job steps", id, &error);
        }
    }

    pub(super) async fn record_folders(&self, id: &JobId, folders: &[JobFolder]) {
        if let Err(error) = self.deps.jobs.save_folders(id, folders).await {
            self.log_lost("Cannot record the folders of a job", id, &error);
        }
    }

    /// Stores steps the worker is about to begin and tells it whether they are. The job goes on also when
    /// they cannot be stored: they only matter to a later resume, which then fails instead of guessing. The worker
    /// does not make an edit without its record, nor a step of which an older one is stored: of an earlier attempt, or
    /// of the same one before the source changed.
    pub(super) async fn record_intents(
        &self,
        id: &JobId,
        worker: &dyn WorkerHandle,
        batch: u64,
        steps: &[IntendedStep],
    ) {
        let saved = self.deps.jobs.save_intents(id, steps).await;
        worker.intents_recorded(batch, saved.is_ok());
        if let Err(error) = saved {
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
