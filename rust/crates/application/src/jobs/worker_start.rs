//! Counterpart of `packages/application/src/jobs/worker-start.ts` and of the queue of
//! `JobCoordinator`: which job starts next, and how.

use std::sync::Arc;

use fdash_domain::{DomainError, Job, JobId, JobKind, JobStatus};

use super::coordination::Coordination;
use super::job_rules::{Slot, check_answer, refused, refused_in_status};
use super::recorded_steps::StoredSteps;
use super::running_job::{RunningJob, Worker};
use super::state::QueuedJob;
use super::worker_events::WorkerEvents;
use crate::JobAnswer;
use crate::ports::{NoRecordedSteps, WorkerStartRequest};

impl Coordination {
    /// Queues a saved job and starts what has room. Answers the job as it is then.
    pub(super) async fn enqueue(self: &Arc<Self>, job: Job) -> Job {
        self.add_to_queue(job.clone());
        self.pump().await;
        let state = self.state();
        state.current(&job.id).cloned().unwrap_or(job)
    }

    pub(super) fn add_to_queue(&self, job: Job) {
        // A download's lane and roots follow from what it runs (its plugin operation).
        let planned = self.planned(job.clone());
        let slot = Slot::of(planned.plan.as_deref(), &self.deps.limits);
        self.state().queued.push(QueuedJob { job, slot });
    }

    /// Starts queued jobs while their lane and roots have room, unless a restart holds them.
    pub(super) async fn pump(self: &Arc<Self>) {
        let mut index = 0;
        while let Some(has_room) = self.has_room(index) {
            if !has_room {
                index += 1;
                continue;
            }
            let queued = self.state().queued.remove(index);
            if !self.launch(&queued).await {
                // It stays queued, in memory and in the store, and is tried again on the next change
                // (a submission, a finished job).
                self.state().queued.insert(index, queued);
                index += 1;
            }
        }
    }

    /// Whether the queued job at `index` may start now; `None` behind the last one and while held.
    fn has_room(&self, index: usize) -> Option<bool> {
        let state = self.state();
        let queued = state.queued.get(index).filter(|_| !state.held)?;
        let running = state.running.iter().map(|running| &running.slot);
        Some(queued.slot.has_room(running, &self.deps.limits))
    }

    /// Marks a queued job running and starts its worker. False when the job could not be marked
    /// running and must stay queued; a worker that cannot start fails the job.
    async fn launch(self: &Arc<Self>, queued: &QueuedJob) -> bool {
        let running = JobStatus::Running;
        let Ok(mut job) = self.transition_and_save(&queued.job, running).await else {
            return false;
        };
        self.state().running.push(RunningJob {
            job: job.clone(),
            slot: queued.slot.clone(),
            worker: None,
            question: None,
            result: None,
        });
        if let Err(error) = self.start_worker(&mut job).await {
            let id = &job.id;
            self.state().running.retain(|running| running.job.id != *id);
            let failed = JobStatus::Failed;
            if let Some(ended) = self.settle_and_remember(&job, failed, Some(error)).await {
                self.ended(&ended);
            }
        }
        true
    }

    async fn start_worker(self: &Arc<Self>, job: &mut Job) -> Result<(), DomainError> {
        let request = self.worker_request(job).await?;
        let started = self.deps.pool.start(request)?;
        let events = Arc::new(WorkerEvents::new(started.events));
        if let Some(running) = self.state().running_mut(&job.id) {
            running.job = job.clone();
            running.worker = Some(Worker {
                handle: started.handle,
                events: Arc::clone(&events),
            });
        }
        let listening = Arc::clone(self).listen(job.id.clone(), events);
        self.deps.tasks.spawn(listening);
        Ok(())
    }

    /// What the worker of a job just marked running gets: a plugin task's plugin, a plan's plugins, and
    /// the steps done before (a resumed job), which are skipped.
    async fn worker_request(&self, job: &mut Job) -> Result<WorkerStartRequest, DomainError> {
        if job.kind == JobKind::Download {
            let run = self.download_run(&job.id);
            let run = run.ok_or_else(|| refused("The download's run is gone", &job.id))?;
            let planned = self.planned(job.clone());
            let download = self.prepare_download(&planned, run).await?;
            return Ok(WorkerStartRequest {
                job: job.clone(),
                recorded_steps: Arc::new(NoRecordedSteps),
                plugin_task: None,
                plan_plugins: None,
                download: Some(download),
            });
        }
        let plugin_task = self.prepare_plugin_task(job).await?;
        let plan_plugins = self.prepare_plan_plugins(job).await?;
        let recorded_steps = StoredSteps {
            jobs: Arc::clone(&self.deps.jobs),
            job_id: job.id.clone(),
        };
        Ok(WorkerStartRequest {
            job: job.clone(),
            recorded_steps: Arc::new(recorded_steps),
            plugin_task,
            plan_plugins,
            download: None,
        })
    }

    /// Hands an answer to a job waiting for input; the job runs again.
    pub(super) async fn answer(&self, id: &JobId, answer: JobAnswer) -> Result<(), DomainError> {
        let asked = {
            let state = self.state();
            let running = state.running(id);
            let running = running.filter(|running| running.job.status == JobStatus::WaitingInput);
            running.and_then(|running| Some((running.job.clone(), running.question.clone()?)))
        };
        let Some((job, question)) = asked else {
            let job = self.latest(id).await?;
            let message = "The job is not waiting for an answer";
            return Err(refused_in_status(message, &job));
        };
        check_answer(id, &question, &answer)?;
        let running = self.transition_and_save(&job, JobStatus::Running).await?;
        if let Some(entry) = self.state().running_mut(id) {
            entry.job = running;
            entry.question = None;
            if let Some(worker) = &entry.worker {
                worker.handle.answer(answer);
            }
        }
        Ok(())
    }
}
