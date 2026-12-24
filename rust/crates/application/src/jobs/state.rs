//! Counterpart of the fields of `JobCoordinator` in `packages/application/src/jobs/job-coordinator.ts`
//! and of `restart-hold.ts`: the jobs in memory.

use std::collections::HashMap;

use fdash_domain::{Job, JobId, JobStatus};

use super::download_jobs::DownloadEntry;
use super::job_rules::Slot;
use super::running_job::RunningJob;
use super::upload_jobs::UploadEntry;
use crate::JobView;

pub(super) struct QueuedJob {
    pub(super) job: Job,
    pub(super) slot: Slot,
}

/// What the coordinator knows without its store.
#[derive(Default)]
pub(super) struct State {
    /// In the order they start.
    pub(super) queued: Vec<QueuedJob>,
    /// In the order they started.
    pub(super) running: Vec<RunningJob>,
    pub(super) uploads: HashMap<JobId, UploadEntry>,
    pub(super) downloads: HashMap<JobId, DownloadEntry>,
    /// Jobs whose last save failed.
    pub(super) unsaved: HashMap<JobId, Job>,
    /// A restart is scheduled or in progress: queued jobs wait (brief 8.4).
    pub(super) held: bool,
}

impl State {
    pub(super) fn running(&self, id: &JobId) -> Option<&RunningJob> {
        self.running.iter().find(|running| running.job.id == *id)
    }

    pub(super) fn running_mut(&mut self, id: &JobId) -> Option<&mut RunningJob> {
        let mut running = self.running.iter_mut();
        running.find(|running| running.job.id == *id)
    }

    pub(super) fn queued(&self, id: &JobId) -> Option<&Job> {
        let mut queued = self.queued.iter().map(|queued| &queued.job);
        queued.find(|job| job.id == *id)
    }

    /// Jobs with a worker process and uploads.
    pub(super) fn running_jobs(&self) -> usize {
        self.running.len() + self.uploads.len()
    }

    /// The job as it is held in memory, if it is.
    pub(super) fn current(&self, id: &JobId) -> Option<&Job> {
        let running = self.running(id).map(|running| &running.job);
        running
            .or_else(|| self.queued(id))
            .or_else(|| self.apart(id))
    }

    /// The live state of a job whose stored record says less.
    pub(super) fn live(&self, id: &JobId) -> Option<JobView> {
        if let Some(running) = self.running(id) {
            return Some(JobView {
                question: running.question.clone(),
                ..running.job.clone().into()
            });
        }
        if let Some(job) = self.queued(id).filter(|_| self.held) {
            return Some(JobView {
                held_for_restart: true,
                ..job.clone().into()
            });
        }
        self.apart(id).cloned().map(JobView::from)
    }

    /// Whether clients see the job as held: a queued job while a restart is scheduled.
    pub(super) fn holds(&self, job: &Job) -> bool {
        self.held && job.status == JobStatus::Queued
    }

    /// A job without a place in the queue: an upload, an unclaimed download, an unsaved job.
    fn apart(&self, id: &JobId) -> Option<&Job> {
        let upload = self.uploads.get(id).map(|upload| &upload.job);
        let download = self.downloads.get(id).filter(|entry| !entry.is_claimed());
        upload
            .or_else(|| download.map(|entry| &entry.job))
            .or_else(|| self.unsaved.get(id))
    }
}
