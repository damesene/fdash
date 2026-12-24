//! Counterpart of `packages/application/src/jobs/download-jobs.ts`: the download jobs of the
//! coordinator (ADR-0033). A new download waits, unclaimed and without a worker, until its browser
//! fetches it; then it is queued and runs in a worker like a plan job.

use std::sync::Arc;

use fdash_domain::{
    DomainError, DomainErrorCode, DownloadInterruption, DownloadRun, Job, JobId, JobKind,
    JobStatus, PlanId, UserId, download_interrupted, download_plan,
};

use super::coordination::Coordination;
use super::download_bytes::{FileReceiver, FileSender, cancelled, download_bytes, file_slot};
use super::job_rules::{job_error, refused, refused_in_status};
use crate::ports::{DownloadFile, IncomingStream};

/// A download unclaimed for this long fails (ADR-0033): its browser never fetched it. The maintenance
/// pass checks it, so it fails between this and this plus the maintenance interval.
pub const DOWNLOAD_CLAIM_MS: i64 = 2 * 60 * 1000;

/// A download job in memory: its run and where its file comes.
pub(super) struct DownloadEntry {
    /// The job while it is unclaimed; once claimed it is among the queued and running ones.
    pub(super) job: Job,
    run: DownloadRun,
    /// When it began to wait for its browser (`Clock::elapsed`).
    offered_at: i64,
    sender: FileSender,
    /// Taken by the browser's request that claims the download.
    receiver: Option<FileReceiver>,
}

impl DownloadEntry {
    pub(super) fn is_claimed(&self) -> bool {
        self.receiver.is_none()
    }
}

impl Coordination {
    pub(super) fn download_run(&self, id: &JobId) -> Option<DownloadRun> {
        let state = self.state();
        state.downloads.get(id).map(|entry| entry.run.clone())
    }

    /// The job with what it runs as its plan, for its lane, roots and plugins; never saved.
    pub(super) fn planned(&self, job: Job) -> Job {
        let Some(run) = self.download_run(&job.id) else {
            return job;
        };
        // A plan id takes what a job id takes; without a plan the worker would refuse the job.
        let plan = PlanId::parse(job.id.as_str()).map(|id| Arc::new(download_plan(id, &run)));
        Job {
            plan: plan.ok(),
            ..job
        }
    }

    pub(super) async fn create_download(
        &self,
        job: Job,
        run: DownloadRun,
    ) -> Result<Job, DomainError> {
        match self.latest(&job.id).await {
            Err(error) if error.code == DomainErrorCode::NotFound => {}
            known => return known,
        }
        if job.kind != JobKind::Download || job.status != JobStatus::Queued {
            let message = "Only a new queued download job can be created";
            return Err(refused(message, &job.id));
        }
        // A scheduled restart would end the download; the browser could not continue it.
        if self.state().held {
            let message = "fdash restarts soon; download after the restart";
            let code = DomainErrorCode::Conflict;
            return Err(job_error(code, message, &job.id, []));
        }
        self.save(&job).await?;
        let (sender, receiver) = file_slot();
        let entry = DownloadEntry {
            job: job.clone(),
            run,
            offered_at: self.deps.clock.elapsed(),
            sender,
            receiver: Some(receiver),
        };
        self.state().downloads.insert(job.id.clone(), entry);
        Ok(job)
    }

    pub(super) async fn claim_download(
        self: &Arc<Self>,
        id: &JobId,
        owner_id: &UserId,
    ) -> Result<DownloadFile, DomainError> {
        let claimed = {
            let mut state = self.state();
            let entry = state.downloads.get_mut(id);
            let entry = entry.filter(|entry| entry.job.owner_id == *owner_id);
            entry.map(|entry| {
                let receiver = entry.receiver.take();
                receiver.map(|receiver| (entry.job.clone(), entry.run.clone(), receiver))
            })
        };
        let Some(claimed) = claimed else {
            return Err(self.why_unclaimable(id, owner_id).await);
        };
        let Some((job, run, receiver)) = claimed else {
            return Err(refused("The download was fetched already", id));
        };
        self.enqueue(job).await;
        Ok(DownloadFile {
            file_name: run.file_name,
            mime: run.mime,
            bytes: download_bytes(Arc::clone(self), id.clone(), receiver),
        })
    }

    async fn why_unclaimable(&self, id: &JobId, owner_id: &UserId) -> DomainError {
        let is_theirs = |job: &Job| job.owner_id == *owner_id && job.kind == JobKind::Download;
        match self.latest(id).await.ok().filter(is_theirs) {
            Some(job) => refused_in_status("The download ended", &job),
            None => job_error(DomainErrorCode::NotFound, "Download not found", id, []),
        }
    }

    pub(super) async fn expire_downloads(&self, offered_before: i64) -> usize {
        let old: Vec<JobId> = {
            let state = self.state();
            let entries = state.downloads.values();
            let old =
                entries.filter(|entry| !entry.is_claimed() && entry.offered_at < offered_before);
            old.map(|entry| entry.job.id.clone()).collect()
        };
        for id in &old {
            let error = download_interrupted(DownloadInterruption::NotFetched);
            let entry = self.state().downloads.remove(id);
            if let Some(entry) = entry {
                self.fail_queued(&entry.job, error.clone()).await;
                entry.sender.end(error);
            }
        }
        old.len()
    }

    /// `None` when `id` is no unclaimed download: a claimed one is queued or running.
    pub(super) async fn cancel_unclaimed(&self, id: &JobId) -> Option<Result<(), DomainError>> {
        let entry = {
            let mut state = self.state();
            state
                .downloads
                .get(id)
                .filter(|entry| !entry.is_claimed())?;
            state.downloads.remove(id)?
        };
        let status = JobStatus::Cancelled;
        let ended = self.settle_and_remember(&entry.job, status, None).await;
        entry.sender.end(cancelled(id));
        Some(match ended {
            Some(_) => Ok(()),
            None => Err(refused("The download cannot be cancelled", id)),
        })
    }

    /// The worker of download `id` began its file. A stream nobody waits for is cancelled.
    pub(super) fn offer_file(&self, id: &JobId, stream: Box<dyn IncomingStream>) {
        let unwanted = match self.state().downloads.get_mut(id) {
            Some(entry) => entry.sender.offer(stream),
            None => Some(stream),
        };
        drop(unwanted);
    }

    /// A job ended: a download's file that has not come never will.
    pub(super) fn ended(&self, job: &Job) {
        let entry = self.state().downloads.remove(&job.id);
        if let Some(entry) = entry {
            let error = job.error.clone();
            entry
                .sender
                .end(error.unwrap_or_else(|| cancelled(&job.id)));
        }
    }
}
