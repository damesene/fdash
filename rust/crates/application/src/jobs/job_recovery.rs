//! Counterpart of `packages/application/src/jobs/job-recovery.ts`: startup recovery (brief 7.4).

use std::sync::Arc;

use fdash_domain::{
    DomainError, DomainErrorCode, DownloadInterruption, Job, JobId, JobKind, JobStatus,
    UploadInterruption, download_interrupted, transition_job, upload_interrupted,
};
use fdash_json::Json;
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
        // Those of an earlier stop too: the server that started after it may have ended before it had
        // removed their partial files.
        let mut interrupted = self.stored(&[JobStatus::Interrupted]).await?;
        for job in self.stored(&active).await? {
            interrupted.extend(self.interrupt_stored(&job).await);
        }
        self.remove_partial_files(&interrupted).await;
        self.remove_left_files().await;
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

    /// Kills leftover workers and starts to search the folders of `interrupted` jobs for temporary files.
    /// A search can be cut off (a killed worker, a disk that hangs, too many entries), and a job that was
    /// resumed and ended meanwhile is not searched at the next start any more. So each is marked until
    /// its search has ended well, and a marked job that is no longer interrupted is searched again at
    /// each start until then, or until the job leaves the history.
    async fn remove_partial_files(self: &Arc<Self>, interrupted: &[Job]) {
        let ids: Vec<_> = interrupted.iter().map(|job| job.id.clone()).collect();
        let again = self.marked_except(&ids).await;
        if !ids.is_empty() {
            self.note_marks(self.deps.jobs.mark_unsearched(&ids).await);
        }
        let cleanup = self.deps.pool.cleanup_orphans(interrupted).await;
        let jobs = Arc::clone(self);
        let end_marks = async move {
            if cleanup.searched.await && !ids.is_empty() {
                jobs.note_marks(jobs.deps.jobs.clear_unsearched(&ids).await);
            }
        };
        self.deps.tasks.spawn(end_marks.boxed());
        if !again.is_empty() {
            self.search_again(&again);
        }
    }

    /// The stored jobs that are marked as not searched yet, without those in `ids`.
    async fn marked_except(&self, ids: &[JobId]) -> Vec<Job> {
        let marked = self.deps.jobs.unsearched_jobs().await;
        let mut jobs = Vec::new();
        for id in marked.as_deref().unwrap_or_default() {
            if !ids.contains(id) {
                jobs.extend(self.deps.jobs.get(id).await);
            }
        }
        self.note_marks(marked.map(drop));
        jobs
    }

    /// Searches the folders of `jobs` in the background. The pool knows them when this returns, so one
    /// that is queued waits for it.
    fn search_again(self: &Arc<Self>, again: &[Job]) {
        let mut left: Vec<_> = again.iter().map(|job| job.id.clone()).collect();
        let searching = self.deps.pool.search_again(again);
        let jobs = Arc::clone(self);
        let end_marks = async move {
            let searched = searching.await;
            left.retain(|id| !searched.contains(id));
            if !left.is_empty() {
                let left = left.iter().map(|id| Json::from(id.as_str())).collect();
                let message = "Folders of these jobs are searched again at the next start";
                let fields = [("jobIds", Json::List(left))];
                jobs.deps.logger.warn(message, fields);
            }
            if !searched.is_empty() {
                jobs.note_marks(jobs.deps.jobs.clear_unsearched(&searched).await);
            }
        };
        self.deps.tasks.spawn(end_marks.boxed());
    }

    fn note_marks(&self, done: Result<(), DomainError>) {
        if let Err(error) = done {
            let fields = [("error", error_field(&error))];
            let message = "Cannot note which jobs are still to be searched";
            self.deps.logger.warn(message, fields);
        }
    }

    /// Starts to remove the temporary files that jobs of an earlier run had to leave, and goes on in the
    /// background. They are forgotten only when that succeeded; otherwise the next start tries again.
    /// Returns once the pool knows them, so a job of theirs that runs again waits for it.
    async fn remove_left_files(self: &Arc<Self>) {
        let left = match self.deps.jobs.left_files().await {
            Ok(left) if left.is_empty() => return,
            Ok(left) => left,
            Err(error) => {
                let message = "Cannot read which files jobs left behind";
                let fields = [("error", error_field(&error))];
                return self.deps.logger.warn(message, fields);
            }
        };
        let removing = self.deps.pool.remove_left_files(&left);
        let jobs = Arc::clone(self);
        let forget = async move {
            if !removing.await {
                return;
            }
            let ids: Vec<_> = left.into_iter().map(|left| left.job_id).collect();
            if let Err(error) = jobs.deps.jobs.forget_left_files(&ids).await {
                let fields = [("error", error_field(&error))];
                jobs.deps.logger.warn("Cannot forget removed files", fields);
            }
        };
        self.deps.tasks.spawn(forget.boxed());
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
