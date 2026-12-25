//! The housekeeping of stored jobs, plans, drafts, uploads and downloads that have expired.

use std::sync::Arc;

use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::{Json, from_integer};

use super::download_jobs::DOWNLOAD_CLAIM_MS;
use crate::ports::{
    Clock, DownloadScheduler, JobRepository, JobScheduler, Logger, PlanStore, UploadScheduler,
    error_field,
};

/// An upload whose next file has not begun for this long fails (ADR-0029): the browser that sends it
/// is gone (a tab closed between two files, or before the first).
pub const UPLOAD_IDLE_MS: i64 = 10 * 60 * 1000;

/// A page's task that left nothing to look at (`Job::is_spent`, or its plan is gone) is removed this long after its end: clients
/// do not list it, but one that missed its last event can still ask how it ended.
pub const SPENT_TASK_MS: i64 = 10 * 60 * 1000;

/// Housekeeping of stored state (brief 10.3, 10.4): removes expired pending plans, prunes finished
/// jobs, expires old drafts, fails uploads whose browser stopped sending and downloads it never
/// fetched. Queued, active and interrupted jobs are never pruned (the repository's `prune` touches only
/// finished jobs). Drafts go through the scheduler, so their clients hear of the removal and no draft
/// change in flight saves an expired draft again. The composition root runs it at startup and
/// periodically; it needs no identity, because it acts for nobody.
#[derive(Debug, Clone)]
pub struct Maintenance {
    pub plans: Arc<dyn PlanStore>,
    pub jobs: Arc<dyn JobRepository>,
    pub scheduler: Arc<dyn JobScheduler>,
    pub uploads: Arc<dyn UploadScheduler>,
    pub downloads: Arc<dyn DownloadScheduler>,
    pub clock: Arc<dyn Clock>,
    pub logger: Arc<dyn Logger>,
    /// Finished jobs are removed this long after they finished (`jobs.retentionDays`).
    pub job_retention_ms: i64,
    /// Drafts are removed this long after they were created (`jobs.draftExpiryHours`).
    pub draft_expiry_ms: i64,
}

/// What one maintenance run removed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MaintenanceReport {
    pub expired_plans: usize,
    /// Finished jobs past their retention.
    pub pruned_jobs: usize,
    /// Tasks of pages that ended longer than [`SPENT_TASK_MS`] ago.
    pub spent_tasks: usize,
    pub expired_drafts: usize,
    /// Uploads that waited for their next file longer than [`UPLOAD_IDLE_MS`].
    pub stalled_uploads: usize,
    /// Downloads not fetched within [`DOWNLOAD_CLAIM_MS`].
    pub unclaimed_downloads: usize,
}

impl MaintenanceReport {
    fn fields(self) -> [(&'static str, Json); 6] {
        let count = |count| Json::Number(from_integer(i64::try_from(count).unwrap_or(i64::MAX)));
        [
            ("expiredPlans", count(self.expired_plans)),
            ("prunedJobs", count(self.pruned_jobs)),
            ("spentTasks", count(self.spent_tasks)),
            ("expiredDrafts", count(self.expired_drafts)),
            ("stalledUploads", count(self.stalled_uploads)),
            ("unclaimedDownloads", count(self.unclaimed_downloads)),
        ]
    }
}

impl Maintenance {
    pub async fn run(&self) -> MaintenanceReport {
        let (now, elapsed) = (self.clock.now(), self.clock.elapsed());
        let expired_plans = self.plans.sweep().await;
        let pruned = self.jobs.prune(now - self.job_retention_ms).await;
        let spent = self.remove_spent_tasks(now - SPENT_TASK_MS).await;
        let created_before = now - self.draft_expiry_ms;
        let drafts = self.scheduler.expire_drafts(created_before).await;
        let idle_before = elapsed - UPLOAD_IDLE_MS;
        let stalled = self.uploads.expire_stalled_uploads(idle_before).await;
        let offered_before = elapsed - DOWNLOAD_CLAIM_MS;
        let downloads = &self.downloads;
        let unclaimed = downloads.expire_unclaimed_downloads(offered_before).await;
        let report = MaintenanceReport {
            expired_plans,
            pruned_jobs: self.count(pruned, "Cannot prune old jobs"),
            spent_tasks: self.count(spent, "Cannot remove the ended tasks of pages"),
            expired_drafts: self.count(drafts, "Cannot expire old drafts"),
            stalled_uploads: self.count(stalled, "Cannot expire stalled uploads"),
            unclaimed_downloads: self.count(unclaimed, "Cannot expire unclaimed downloads"),
        };
        if report != MaintenanceReport::default() {
            self.logger.info("Maintenance done", report.fields());
        }
        report
    }

    /// Through the scheduler, so clients hear of the removal. A task whose plan nobody can open any more
    /// (it expired, was discarded or was started) has nothing left to look at either. One that cannot be
    /// removed stays for the next run and holds up no other.
    async fn remove_spent_tasks(&self, finished_before: i64) -> Result<usize, DomainError> {
        let mut removed = 0;
        for task in self.jobs.ended_page_tasks(finished_before).await? {
            if let Some(plan) = &task.plan_id
                && self.plans.holds(plan, &task.owner_id).await
            {
                continue;
            }
            match self.scheduler.discard(&task.id).await {
                Ok(()) => removed += 1,
                Err(error) if error.code == DomainErrorCode::NotFound => {}
                Err(error) => {
                    let fields = [
                        ("jobId", task.id.as_str().into()),
                        ("error", error_field(&error)),
                    ];
                    let message = "Cannot remove an ended task of a page";
                    self.logger.error(message, fields);
                }
            }
        }
        Ok(removed)
    }

    /// How many were removed; none after a failure, which is logged.
    fn count(&self, removed: Result<usize, DomainError>, failure: &str) -> usize {
        removed.unwrap_or_else(|error| {
            self.logger.error(failure, [("error", error_field(&error))]);
            0
        })
    }
}
