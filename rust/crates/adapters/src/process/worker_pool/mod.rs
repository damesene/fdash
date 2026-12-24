//! Counterpart of `packages/adapters-node/src/process/fork-worker-pool.ts`.

mod announced_partials;
mod cleanup_worker;
mod cleanups;
mod download_stream;
mod handle;
mod messages;
mod options;
mod plugin_jobs;
mod recorded_steps;
mod start_job;
mod stop;
mod supervised_worker;
mod waiting_worker;
mod write_files;

use std::collections::HashSet;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::ports::{
    LeftFiles, OrphanCleanup, ProcessSpec, StartedProcess, StartedWorker, WorkerPool,
    WorkerStartRequest,
};
use fdash_contracts::WorkerRoot;
use fdash_domain::{DomainError, Job, JobId, RootId, VfsPath};
use fdash_json::Json;
use futures_util::FutureExt as _;
use futures_util::future::BoxFuture;
use tokio::task::JoinHandle;

pub use options::{
    SandboxHello, WorkerLimits, WorkerPluginOptions, WorkerPoolOptions, WorkerRoots,
    heartbeat_interval_for,
};

use cleanup_worker::{cleanup_job, run_cleanup_worker};
use cleanups::{CleanupWork, Cleanups, grouped_by_roots, search_of};
use handle::worker_channel;
use start_job::roots_of;
use supervised_worker::SupervisedWorker;
use waiting_worker::{Gate, start_when_open};

/// Marks a worker's command line so orphans are found by job id, never by PID alone.
pub const WORKER_JOB_ARG: &str = "--fdash-job=";

/// Starts one worker process per job and supervises it (brief 7.1, 7.3, 7.4; ADR-0007): checks every
/// message, enforces the heartbeat timeout and the cancel escalation (cancel, SIGTERM after the grace
/// period, SIGKILL after another), and deletes the partial files of the steps a killed worker had not
/// finished. Startup recovery kills leftover workers and runs the partial-file cleanup in a worker
/// process. Process mechanics only: no queueing, no status changes, no persistence.
///
/// Each worker has one task that owns its state; it runs on the tokio runtime of the caller.
#[derive(Debug)]
pub struct ProcessWorkerPool {
    options: Arc<WorkerPoolOptions>,
    cleanups: Cleanups,
}

impl ProcessWorkerPool {
    pub fn new(options: WorkerPoolOptions) -> Self {
        Self {
            options: Arc::new(options),
            cleanups: Cleanups::default(),
        }
    }

    /// Returns when the cleanup workers have ended (for tests and an orderly shutdown).
    pub async fn cleanup_done(&self) {
        Gate::all_opened(self.cleanups.all_gates()).await;
    }

    /// Removes partial files in a cleanup worker, whether or not somebody waits for the answer, which
    /// is whether it did all of `work`; `None` when there is nothing it could reach. A job of `work`
    /// starts no worker meanwhile.
    fn remove_partials(&self, name: &str, work: &[CleanupWork]) -> Option<JoinHandle<bool>> {
        let mut seen = HashSet::new();
        let roots: Vec<WorkerRoot> = work
            .iter()
            .flat_map(CleanupWork::roots)
            .filter(|id| seen.insert(*id))
            .filter_map(|id| self.options.worker_roots.describe(id))
            .collect();
        if roots.is_empty() {
            return None;
        }
        let id = format!("{name}-{}", self.options.clock.now());
        let job = cleanup_job(id, roots, work);
        let options = Arc::clone(&self.options);
        // Dropped when the task ends, however it does: that opens the gate.
        let running = self
            .cleanups
            .hold(work.iter().map(|work| work.job_id.clone()));
        Some(tokio::spawn(async move {
            let _running = running;
            run_cleanup_worker(&options, job).await
        }))
    }

    fn is_configured(&self, root: &RootId) -> bool {
        self.options.worker_roots.describe(root).is_some()
    }
}

/// Whether a cleanup did all it was asked to; there was nothing to do for `None`.
async fn ended_well(cleanup: Option<JoinHandle<bool>>) -> bool {
    match cleanup {
        Some(cleanup) => cleanup.await.unwrap_or(false),
        None => true,
    }
}

/// Starts the process of the worker for `id`.
fn spawn_worker(options: &WorkerPoolOptions, id: &str) -> Result<StartedProcess, DomainError> {
    options.launcher.spawn(&ProcessSpec {
        program: options.worker.clone(),
        args: vec![format!("{WORKER_JOB_ARG}{id}")],
        env: options.env.clone(),
        same_group: false,
    })
}

#[async_trait]
impl WorkerPool for ProcessWorkerPool {
    fn start(&self, request: WorkerStartRequest) -> Result<StartedWorker, DomainError> {
        let roots = roots_of(&request, &self.options)?;
        let (started, link) = worker_channel();
        let worker = SupervisedWorker::new(Arc::clone(&self.options), request, roots, link);
        let gates = self.cleanups.gates_of(worker.job_id());
        if gates.is_empty() {
            let process = worker.spawn()?;
            tokio::spawn(worker.supervise(process));
        } else {
            tokio::spawn(start_when_open(gates, worker));
        }
        Ok(started)
    }

    async fn cleanup_orphans(&self, jobs: &[Job]) -> OrphanCleanup {
        if let Some(orphans) = self.options.orphans.as_ref().filter(|_| !jobs.is_empty()) {
            let ids = jobs.iter().map(|job| job.id.clone()).collect();
            for pid in orphans.kill_workers(ids).await {
                let message = "Killed a worker left over from a previous run";
                self.options.logger.warn(message, [("pid", pid.into())]);
            }
        }
        let search = self.remove_partials("cleanup", &search_of(jobs));
        OrphanCleanup {
            searched: ended_well(search).boxed(),
        }
    }

    /// One worker for all jobs that use the same roots, so a disk that hangs stops no other search.
    fn search_again(&self, jobs: &[Job]) -> BoxFuture<'static, Vec<JobId>> {
        let mut work = search_of(jobs);
        for work in &mut work {
            work.unbounded = true;
        }
        let groups = grouped_by_roots(work, |root| self.is_configured(root));
        let searches: Vec<_> = (0..)
            .zip(groups)
            .map(|(index, work): (u32, _)| {
                let search = self.remove_partials(&format!("cleanup-again-{index}"), &work);
                (work, search)
            })
            .collect();
        let mut ids: Vec<JobId> = jobs.iter().map(|job| job.id.clone()).collect();
        let finished = async move {
            for (work, search) in searches {
                if !ended_well(search).await {
                    let unfinished: HashSet<&JobId> =
                        work.iter().map(|work| &work.job_id).collect();
                    ids.retain(|id| !unfinished.contains(id));
                }
            }
            ids
        };
        finished.boxed()
    }

    /// In a worker of its own, so a disk that still hangs holds up no other resumed job.
    fn remove_left_files(&self, left: &[LeftFiles]) -> BoxFuture<'static, bool> {
        let mut unreachable = Vec::new();
        let mut work = Vec::new();
        for left in left {
            let (files, gone): (Vec<VfsPath>, Vec<VfsPath>) = left
                .files
                .iter()
                .cloned()
                .partition(|file| self.is_configured(file.root_id()));
            unreachable.extend(gone.iter().map(|file| file.to_string().into()));
            if !files.is_empty() {
                work.push(CleanupWork {
                    job_id: left.job_id.clone(),
                    places: Vec::new(),
                    files,
                    unbounded: false,
                });
            }
        }
        if !unreachable.is_empty() {
            let message = "Temporary files stay in roots that are no longer configured";
            let files = ("files", Json::List(unreachable));
            self.options.logger.warn(message, [files]);
        }
        ended_well(self.remove_partials("cleanup-left", &work)).boxed()
    }
}
