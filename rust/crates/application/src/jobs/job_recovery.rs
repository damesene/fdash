//! Counterpart of `packages/application/src/jobs/job-recovery.ts`: startup recovery (brief 7.4).

use std::sync::Arc;

use fdash_domain::{
    DomainError, DomainErrorCode, DownloadInterruption, Job, JobKind, JobStatus,
    UploadInterruption, download_interrupted, transition_job, upload_interrupted,
};
use futures_util::FutureExt as _;

use super::coordination::Coordination;
use super::job_rules::{cannot_run_reason, job_error};
use crate::ports::{JobListFilter, JobOwner, error_field};

impl Coordination {
    /// Jobs left active by a previous run become interrupted (a plugin task whose plugin was removed
    /// also not resumable, OQ-5), except uploads and downloads, which fail: their browser request is
    /// gone (ADR-0029, ADR-0033). Their leftover workers and partial files are cleaned up, like files
    /// that failed jobs had to leave, and the stored queued jobs that can run are queued in the order
    /// they were created; the others fail with the reason.
    pub(super) async fn recover(self: &Arc<Self>) -> Result<(), DomainError> {
        self.settle_prepared_retries().await?;
        let active = [
            JobStatus::Running,
            JobStatus::Cancelling,
            JobStatus::WaitingInput,
        ];
        let mut interrupted = Vec::new();
        for job in self.stored(&active).await? {
            interrupted.extend(self.interrupt_stored(&job).await);
        }
        drop(self.deps.pool.cleanup_orphans(&interrupted).await);
        let cleanup = Arc::clone(self).remove_left_files();
        self.deps.tasks.spawn(cleanup.boxed());
        let mut queued = self.stored(&[JobStatus::Queued]).await?;
        queued.sort_by_key(|job| job.created_at);
        for job in queued {
            match start_problem(&job) {
                Some(error) => self.fail_queued(&job, error).await,
                None => self.add_to_queue(job),
            }
        }
        self.pump().await;
        Ok(())
    }

    pub(super) async fn stored(&self, statuses: &[JobStatus]) -> Result<Vec<Job>, DomainError> {
        let filter = JobListFilter {
            owner: JobOwner::All,
            statuses: Some(statuses.to_vec()),
            limit: None,
        };
        self.deps.jobs.list(filter).await
    }

    /// Settles a job a previous run left active. Answers it when it can have left something behind.
    async fn interrupt_stored(&self, job: &Job) -> Option<Job> {
        let error = match job.kind {
            JobKind::Upload => Some(upload_interrupted(UploadInterruption::ServerRestarted)),
            JobKind::Download => Some(download_interrupted(DownloadInterruption::ServerRestarted)),
            JobKind::Plan | JobKind::PluginTask => None,
        };
        if error.is_some() {
            self.settle_and_remember(job, JobStatus::Failed, error)
                .await;
            return None;
        }
        let status = JobStatus::Interrupted;
        let mut next = self.settle_and_remember(job, status, None).await?;
        let plugins = self.deps.plugin_tasks.as_ref();
        // A task whose plugin was removed cannot be resumed, only discarded (OQ-5).
        if let Some(reason) = plugins.and_then(|plugins| plugins.interrupted_reason(&next)) {
            next.not_resumable = Some(reason);
            // Saving logs its failure; the job is interrupted either way.
            drop(self.save(&next).await);
        }
        Some(next)
    }

    /// A queued job fails through `Running`, the only status it may fail from.
    pub(super) async fn fail_queued(&self, job: &Job, error: DomainError) {
        let running = JobStatus::Running;
        if let Ok(started) = transition_job(job, running, self.deps.clock.now(), None) {
            let failed = JobStatus::Failed;
            self.settle_and_remember(&started, failed, Some(error))
                .await;
        }
    }

    /// Removes the temporary files that jobs of an earlier run had to leave on a disk that hung, in the
    /// background. They are forgotten only when that succeeded; otherwise the next start tries again.
    async fn remove_left_files(self: Arc<Self>) {
        let left = match self.deps.jobs.left_files().await {
            Ok(left) => left,
            Err(error) => {
                let message = "Cannot read which files jobs left behind";
                let fields = [("error", error_field(&error))];
                return self.deps.logger.warn(message, fields);
            }
        };
        if left.is_empty() || !self.deps.pool.remove_left_files(&left).await {
            return;
        }
        let ids: Vec<_> = left.into_iter().map(|left| left.job_id).collect();
        if let Err(error) = self.deps.jobs.forget_left_files(&ids).await {
            let fields = [("error", error_field(&error))];
            self.deps.logger.warn("Cannot forget removed files", fields);
        }
    }
}

/// Why a stored queued job cannot start in this run.
fn start_problem(job: &Job) -> Option<DomainError> {
    if job.kind == JobKind::Download {
        let reason = DownloadInterruption::ServerRestarted;
        return Some(download_interrupted(reason));
    }
    let reason = cannot_run_reason(job)?;
    let message = format!("This job cannot run: {reason}");
    let reason = ("reason", "notResumable".into());
    let code = DomainErrorCode::Unsupported;
    Some(job_error(code, message, &job.id, [reason]))
}
