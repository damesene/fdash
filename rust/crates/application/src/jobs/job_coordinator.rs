//! The coordinator of jobs as the rest of the core uses it (ADR-0007): queueing, starting, stopping and
//! answering jobs.

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{
    DomainError, DomainErrorCode, DownloadRun, Job, JobId, JobStatus, Plan, UploadRun, UserId,
};

use super::coordination::Coordination;
use super::job_disks::disks_of;
use super::job_rules::{refused, refused_in_status};
use crate::plugins::PluginTaskSupport;
use crate::ports::{
    CancelSource, Clock, DownloadFile, DownloadScheduler, DraftChange, EventPublisher,
    JobRepository, JobScheduler, Logger, RootRegistry, TaskSpawner, UploadFileOutcome,
    UploadFileTicket, UploadScheduler, WorkerPool,
};
use crate::{JobAnswer, JobView, RestartJobs, RunningJobsListener};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct JobCoordinatorLimits {
    /// Jobs running at once in the normal lane (brief 7.2, default 4).
    pub max_concurrent: usize,
    /// Normal-lane jobs touching the same root at once (default 2).
    pub max_concurrent_per_root: usize,
    /// Extra slots for small plans, so they never wait behind a large copy (default 2). 0 turns the
    /// fast lane off: small plans then queue in the normal lane like any other job.
    pub fast_lane_slots: usize,
}

#[derive(Debug, Clone)]
pub struct JobCoordinatorDeps {
    pub jobs: Arc<dyn JobRepository>,
    pub pool: Arc<dyn WorkerPool>,
    pub roots: Arc<dyn RootRegistry>,
    pub events: Arc<dyn EventPublisher>,
    pub clock: Arc<dyn Clock>,
    pub logger: Arc<dyn Logger>,
    pub tasks: Arc<dyn TaskSpawner>,
    pub limits: JobCoordinatorLimits,
    /// Runs plugin tasks and plugin operations; without it they fail as unsupported.
    pub plugin_tasks: Option<Arc<dyn PluginTaskSupport>>,
}

/// Schedules and supervises jobs (brief 7.2, ADR-0007): two FIFO lanes, global and per-root limits,
/// every status change through the domain state machine, saved before it is published. Worker
/// processes are reached only through the `WorkerPool` port; this type never touches processes.
///
/// All state changes, including submission, resume and removal, run one after another, so worker
/// events, user requests and saves never interleave. A request that has begun goes on to its end, also
/// when its caller stops waiting.
///
/// When saving a job that leaves memory fails (it finished, or was found interrupted at startup), the
/// new state is kept there as unsaved: `live` reports it and later requests start from it.
pub struct JobCoordinator(Arc<Coordination>);

impl fmt::Debug for JobCoordinator {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("JobCoordinator")
    }
}

impl JobCoordinator {
    pub fn new(deps: JobCoordinatorDeps) -> Self {
        Self(Arc::new(Coordination::new(deps)))
    }

    /// Startup recovery (brief 7.4), then the recovered queue is started.
    pub async fn start(&self) -> Result<(), DomainError> {
        let recover = |jobs: Arc<Coordination>| async move { jobs.recover().await };
        self.0.serial(recover).await
    }
}

#[async_trait]
impl JobScheduler for JobCoordinator {
    async fn submit(&self, mut job: Job) -> Result<Job, DomainError> {
        job.disks = disks_of(&*self.0.deps.roots, job.plan.as_deref()).await;
        let submit = |jobs: Arc<Coordination>| async move { jobs.submit(job).await };
        self.0.serial(submit).await
    }

    async fn create_draft(&self, job: Job) -> Result<Job, DomainError> {
        let create = |jobs: Arc<Coordination>| async move { jobs.create_draft(job).await };
        self.0.serial(create).await
    }

    async fn update_draft(&self, id: &JobId, change: DraftChange<'_>) -> Result<Job, DomainError> {
        // `change` belongs to the caller, so only the save goes on without it.
        let turn = self.0.turn().await;
        let changed = self.0.changed_draft(id, change).await?;
        let jobs = Arc::clone(&self.0);
        let save = async move {
            jobs.save(&changed).await?;
            Ok(changed)
        };
        turn.finish(save).await
    }

    async fn consume_draft(&self, based_on: &Job, plan: Arc<Plan>) -> Result<Job, DomainError> {
        let based_on = based_on.clone();
        let disks = disks_of(&*self.0.deps.roots, Some(&plan)).await;
        let consume = |jobs: Arc<Coordination>| async move {
            let consumed = jobs.consume_draft(&based_on, plan, disks);
            consumed.await
        };
        self.0.serial(consume).await
    }

    async fn resume(&self, id: &JobId) -> Result<Job, DomainError> {
        let id = id.clone();
        let resume = |jobs: Arc<Coordination>| async move {
            let job = jobs.latest(&id).await?;
            let queued = jobs.transition_and_save(&job, JobStatus::Queued).await?;
            Ok(jobs.enqueue(queued).await)
        };
        self.0.serial(resume).await
    }

    async fn retry(&self, failed_id: &JobId, retry: Job) -> Result<Job, DomainError> {
        let failed_id = failed_id.clone();
        let retry = |jobs: Arc<Coordination>| async move { jobs.retry(&failed_id, retry).await };
        self.0.serial(retry).await
    }

    async fn discard(&self, id: &JobId) -> Result<(), DomainError> {
        let id = id.clone();
        let discard = |jobs: Arc<Coordination>| async move { jobs.discard(&id).await };
        self.0.serial(discard).await
    }

    async fn expire_drafts(&self, created_before: i64) -> Result<usize, DomainError> {
        let expire = move |jobs: Arc<Coordination>| async move {
            let expired = jobs.expire_drafts(created_before);
            expired.await
        };
        self.0.serial(expire).await
    }

    async fn cancel(&self, id: &JobId) -> Result<(), DomainError> {
        let id = id.clone();
        let cancel = |jobs: Arc<Coordination>| async move { jobs.cancel(&id).await };
        self.0.serial(cancel).await
    }

    async fn answer(&self, id: &JobId, answer: JobAnswer) -> Result<(), DomainError> {
        let id = id.clone();
        let answer = |jobs: Arc<Coordination>| async move { jobs.answer(&id, answer).await };
        self.0.serial(answer).await
    }

    fn live(&self, id: &JobId) -> Option<JobView> {
        self.0.state().live(id)
    }
}

impl Coordination {
    /// The check and the insert run in one turn, so two submissions of one plan never both save.
    async fn submit(self: &Arc<Self>, job: Job) -> Result<Job, DomainError> {
        match self.latest(&job.id).await {
            Err(error) if error.code == DomainErrorCode::NotFound => {}
            known => return known,
        }
        if job.status != JobStatus::Queued {
            let message = format!("Only a queued job can be submitted, not '{}'", job.status);
            return Err(refused(message, &job.id));
        }
        self.save(&job).await?;
        Ok(self.enqueue(job).await)
    }

    async fn discard(&self, id: &JobId) -> Result<(), DomainError> {
        let job = self.latest(id).await?;
        if job.status.is_active() || job.status == JobStatus::Queued {
            let message = "Cancel the job before removing it";
            return Err(refused_in_status(message, &job));
        }
        self.deps.jobs.delete(id).await?;
        self.state().unsaved.remove(id);
        self.publish_removed(&job);
        Ok(())
    }

    async fn hold(self: &Arc<Self>, held: bool) {
        let queued: Vec<Job> = {
            let mut state = self.state();
            if state.held == held {
                return;
            }
            state.held = held;
            let queued = state.queued.iter();
            queued.map(|queued| queued.job.clone()).collect()
        };
        for job in &queued {
            self.publish_job(job);
        }
        self.pump().await;
    }
}

/// Upload jobs (ADR-0029): their states, in the coordinator's order, without a worker.
#[async_trait]
impl UploadScheduler for JobCoordinator {
    async fn start_upload(&self, job: Job, run: UploadRun) -> Result<Job, DomainError> {
        let start = |jobs: Arc<Coordination>| async move { jobs.start_upload(job, run).await };
        self.0.serial(start).await
    }

    async fn begin_file(
        &self,
        id: &JobId,
        owner_id: &UserId,
        index: usize,
        abort: CancelSource,
    ) -> Result<UploadFileTicket, DomainError> {
        // Not a task of its own: a caller that went away must not begin a file nobody will end.
        let _turn = self.0.turn().await;
        self.0.begin_file(id, owner_id, index, abort).await
    }

    fn file_progress(&self, id: &JobId, index: usize, bytes: u64) {
        self.0.file_progress(id, index, bytes);
    }

    async fn end_file(
        &self,
        id: &JobId,
        index: usize,
        outcome: UploadFileOutcome,
    ) -> Result<Job, DomainError> {
        let id = id.clone();
        let end = move |jobs: Arc<Coordination>| async move {
            let ended = jobs.end_file(&id, index, outcome);
            ended.await
        };
        self.0.serial(end).await
    }

    async fn expire_stalled_uploads(&self, idle_before: i64) -> Result<usize, DomainError> {
        let expire = move |jobs: Arc<Coordination>| async move {
            let expired = jobs.expire_uploads(idle_before).await;
            Ok(expired)
        };
        self.0.serial(expire).await
    }
}

/// Download jobs (ADR-0033): unclaimed until their browser fetches them, then run in a worker.
#[async_trait]
impl DownloadScheduler for JobCoordinator {
    async fn create_download(&self, job: Job, run: DownloadRun) -> Result<Job, DomainError> {
        let create = |jobs: Arc<Coordination>| async move { jobs.create_download(job, run).await };
        self.0.serial(create).await
    }

    async fn claim_download(
        &self,
        id: &JobId,
        owner_id: &UserId,
    ) -> Result<DownloadFile, DomainError> {
        let (id, owner_id) = (id.clone(), owner_id.clone());
        let claim = |jobs: Arc<Coordination>| async move {
            let claimed = jobs.claim_download(&id, &owner_id);
            claimed.await
        };
        self.0.serial(claim).await
    }

    async fn expire_unclaimed_downloads(&self, offered_before: i64) -> Result<usize, DomainError> {
        let expire = move |jobs: Arc<Coordination>| async move {
            let expired = jobs.expire_downloads(offered_before).await;
            Ok(expired)
        };
        self.0.serial(expire).await
    }

    fn planned(&self, job: Job) -> Job {
        self.0.planned(job)
    }
}

#[async_trait]
impl RestartJobs for JobCoordinator {
    async fn hold_queued(&self, held: bool) {
        let change = move |jobs: Arc<Coordination>| async move {
            jobs.hold(held).await;
            Ok(())
        };
        // Fails only when it panicked, which is logged where tasks run.
        drop(self.0.serial(change).await);
    }

    async fn interrupt_running(&self) {
        let interrupt = |jobs: Arc<Coordination>| async move {
            jobs.interrupt_all().await;
            Ok(())
        };
        drop(self.0.serial(interrupt).await);
    }

    fn running_jobs(&self) -> usize {
        self.0.state().running_jobs()
    }

    fn on_running_jobs_changed(&self, listener: RunningJobsListener) {
        self.0.add_listener(listener);
    }
}
