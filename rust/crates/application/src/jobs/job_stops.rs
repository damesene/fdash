//! Counterpart of `packages/application/src/jobs/job-stops.ts`.

use std::collections::HashSet;
use std::sync::Arc;

use fdash_domain::{
    DomainError, DownloadInterruption, JobId, JobKind, JobStatus, download_interrupted,
};
use futures_util::future::join_all;

use super::coordination::Coordination;
use super::running_job::RunningJob;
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
            let workers = state.running.iter().filter_map(|entry| {
                let handle = Arc::clone(&entry.worker.as_ref()?.handle);
                Some((entry.job.id.clone(), handle))
            });
            workers.collect()
        };
        let stopping = workers
            .iter()
            .map(|(id, handle)| async move { (!handle.stop().await).then_some(id) });
        let left: HashSet<_> = join_all(stopping).await.into_iter().flatten().collect();
        let running = std::mem::take(&mut self.state().running);
        for entry in running {
            self.keep_last_steps(&entry).await;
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

    /// What a stopped worker reported at last. Its result no longer matters.
    async fn keep_last_steps(&self, entry: &RunningJob) {
        let Some(worker) = &entry.worker else { return };
        let mut last_steps = Vec::new();
        while let Some(event) = worker.events.take() {
            match event {
                WorkerEvent::StepsDone(steps) => last_steps.extend(steps),
                WorkerEvent::Exited { left_files, .. } => {
                    self.remember_left_files(&entry.job.id, left_files).await;
                }
                _ => {}
            }
        }
        if !last_steps.is_empty() {
            self.record_steps(&entry.job.id, &last_steps).await;
        }
    }
}
