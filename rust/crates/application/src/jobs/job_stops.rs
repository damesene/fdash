//! Counterpart of `packages/application/src/jobs/job-stops.ts`.

use std::collections::HashSet;

use fdash_domain::{
    DomainError, DownloadInterruption, JobId, JobKind, JobStatus, download_interrupted,
};
use futures_util::future::{join, join_all};

use super::coordination::Coordination;
use super::running_job::Worker;
use super::worker_events::Handler;
use crate::ports::WorkerEvent;

impl Coordination {
    /// A queued job ends at once; a running job's worker is asked to stop, and the job ends when it
    /// exits. An upload and an unclaimed download go their own ways.
    pub(super) async fn cancel(&self, id: &JobId) -> Result<(), DomainError> {
        if self.state().uploads.contains_key(id) {
            return self.cancel_upload(id).await;
        }
        if let Some(cancelled) = self.cancel_unclaimed(id).await {
            return cancelled;
        }
        let (queued, running) = {
            let state = self.state();
            let running = state.running(id).map(|running| running.job.clone());
            (state.queued(id).cloned(), running)
        };
        if let Some(job) = queued {
            let cancelled = self.transition_and_save(&job, JobStatus::Cancelled).await?;
            self.state().queued.retain(|queued| queued.job.id != *id);
            self.ended(&cancelled);
            return Ok(());
        }
        if let Some(job) = running {
            if job.status == JobStatus::Cancelling {
                return Ok(());
            }
            let cancelling = self
                .transition_and_save(&job, JobStatus::Cancelling)
                .await?;
            if let Some(running) = self.state().running_mut(id) {
                running.job = cancelling;
                running.question = None;
                if let Some(worker) = &running.worker {
                    worker.handle.cancel("user");
                }
            }
            return Ok(());
        }
        // Not in memory: a draft or an interrupted job is discarded; anything else is refused.
        let stored = self.latest(id).await?;
        self.transition_and_save(&stored, JobStatus::Cancelled)
            .await?;
        Ok(())
    }

    /// Stops every running job's worker for a restart (brief 8.4) and settles the jobs: interrupted, to
    /// be resumed after it, except downloads, which fail (their browser request ends with this process,
    /// ADR-0033). A worker is asked to stop first, so the steps it finished are saved and need not be
    /// found again by a resume. A job whose worker cannot be ended keeps its stored status, except a
    /// download: the next start takes it for one that was running, and lets nothing work on it beside that
    /// worker (`job_recovery`).
    pub(super) async fn interrupt_all(&self) {
        let workers: Vec<_> = {
            let state = self.state();
            let running = state.running.iter();
            let workers = running.filter_map(|job| Some((job.job.id.clone(), job.worker.clone()?)));
            workers.collect()
        };
        let stopping = workers
            .iter()
            .map(|(id, worker)| async move { (!self.stop_worker(id, worker).await).then_some(id) });
        let left: HashSet<_> = join_all(stopping).await.into_iter().flatten().collect();
        let running = std::mem::take(&mut self.state().running);
        for entry in running {
            if left.contains(&entry.job.id) {
                let message = "A killed worker does not end; the server stops without it";
                let fields = [("jobId", entry.job.id.as_str().into())];
                self.deps.logger.error(message, fields);
                if entry.job.kind != JobKind::Download {
                    continue;
                }
            }
            let (to, error) = if entry.job.kind == JobKind::Download {
                let error = download_interrupted(DownloadInterruption::ServerRestarted);
                (JobStatus::Failed, Some(error))
            } else {
                (JobStatus::Interrupted, None)
            };
            if let Some(ended) = self.settle_and_remember(&entry.job, to, error).await {
                self.ended(&ended);
            }
        }
    }

    /// Stops a worker and handles what it still reports, in order: it may wait for its begun steps to be
    /// stored before it ends. What else it says, its result too, no longer matters. Answers false when the
    /// worker cannot be ended; nothing it says after that is heard.
    async fn stop_worker(&self, id: &JobId, worker: &Worker) -> bool {
        worker.events.claim();
        let handle_last = async {
            while let Some(reported) = worker.events.next_claimed().await {
                self.record_lines(id, reported.lines).await;
                let Some(event) = reported.event else {
                    continue;
                };
                match event {
                    WorkerEvent::StepsDone(steps) => self.record_steps(id, &steps).await,
                    WorkerEvent::StepsIntended { batch, steps } => {
                        self.record_intents(id, &*worker.handle, batch, &steps)
                            .await;
                    }
                    WorkerEvent::Exited { left_files, .. } => {
                        return self.remember_left_files(id, left_files).await;
                    }
                    _ => {}
                }
            }
        };
        let stop = async {
            let has_ended = worker.handle.stop().await;
            if !has_ended {
                worker.events.close();
            }
            has_ended
        };
        let stopped = join(stop, handle_last);
        let events = &worker.events;
        events.collect_during(Handler::Claimer, stopped).await.0
    }
}
