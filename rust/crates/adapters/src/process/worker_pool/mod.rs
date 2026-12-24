//! Counterpart of `packages/adapters-node/src/process/fork-worker-pool.ts`.

mod announced_partials;
mod cleanup_worker;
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
use std::sync::{Arc, Mutex, PoisonError};

use async_trait::async_trait;
use fdash_application::ports::{
    JobSearch, LeftFiles, OrphanCleanup, ProcessSpec, StartedProcess, StartedWorker, WorkerPool,
    WorkerStartRequest,
};
use fdash_contracts::{WorkerJobCleanup, WorkerRoot};
use fdash_domain::{DomainError, Job, JobId, RootId};
use futures_util::FutureExt as _;
use futures_util::future::{BoxFuture, ready};
use tokio::sync::{oneshot, watch};

pub use options::{
    SandboxHello, WorkerLimits, WorkerPluginOptions, WorkerPoolOptions, WorkerRoots,
    heartbeat_interval_for,
};

use super::partial_files::{PartialFilePlace, partial_file_places};
use cleanup_worker::{cleanup_job, run_cleanup_worker};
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
    /// The startup cleanup worker and the jobs it cleans (P-8).
    cleanup: Mutex<Option<StartupCleanup>>,
}

#[derive(Debug)]
struct StartupCleanup {
    jobs: HashSet<JobId>,
    gate: Gate,
}

/// The jobs whose partial files a cleanup worker removes, and where it looks for them.
type CleanupWork = Vec<(JobId, Vec<PartialFilePlace>)>;

impl ProcessWorkerPool {
    pub fn new(options: WorkerPoolOptions) -> Self {
        Self {
            options: Arc::new(options),
            cleanup: Mutex::new(None),
        }
    }

    /// Returns when the startup cleanup worker has ended (for tests and an orderly shutdown).
    pub async fn cleanup_done(&self) {
        let gate = self.cleanup().as_ref().map(|cleanup| cleanup.gate.clone());
        if let Some(gate) = gate {
            gate.opened().await;
        }
    }

    fn cleanup(&self) -> std::sync::MutexGuard<'_, Option<StartupCleanup>> {
        self.cleanup.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The gate a job has to wait at: its old partial files are still being removed.
    fn gate_of(&self, job: &JobId) -> Option<Gate> {
        let cleanup = self.cleanup();
        let cleanup = cleanup
            .as_ref()
            .filter(|cleanup| cleanup.jobs.contains(job));
        cleanup
            .map(|cleanup| cleanup.gate.clone())
            .filter(|gate| !gate.is_open())
    }

    /// The job for a cleanup worker; `None` when there is nothing it could reach.
    fn cleanup_job(&self, name: &str, work: &CleanupWork) -> Option<WorkerJobCleanup> {
        let mut seen = HashSet::new();
        let places = work.iter().flat_map(|(_, places)| places);
        let ids = places.map(|place| place.dir.root_id());
        let roots: Vec<WorkerRoot> = ids
            .filter(|id| seen.insert((*id).clone()))
            .filter_map(|id: &RootId| self.options.worker_roots.describe(id))
            .collect();
        let id = format!("{name}-{}", self.options.clock.now());
        (!roots.is_empty()).then(|| cleanup_job(id, roots, work))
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
        if let Some(gate) = self.gate_of(worker.job_id()) {
            tokio::spawn(start_when_open(gate, worker));
        } else {
            let process = worker.spawn()?;
            tokio::spawn(worker.supervise(process));
        }
        Ok(started)
    }

    async fn cleanup_orphans(&self, jobs: &[Job]) -> OrphanCleanup {
        let nothing = || OrphanCleanup {
            searched: ready(true).boxed(),
        };
        if jobs.is_empty() {
            return nothing();
        }
        if let Some(orphans) = &self.options.orphans {
            let ids = jobs.iter().map(|job| job.id.clone()).collect();
            for pid in orphans.kill_workers(ids).await {
                let message = "Killed a worker left over from a previous run";
                self.options.logger.warn(message, [("pid", pid.into())]);
            }
        }
        let work: CleanupWork = jobs
            .iter()
            .map(|job| (job.id.clone(), partial_file_places(job)))
            .filter(|(_, places)| !places.is_empty())
            .collect();
        let Some(job) = self.cleanup_job("cleanup", &work) else {
            return nothing();
        };
        let options = Arc::clone(&self.options);
        // Dropped when the task ends, however it does: that opens the gate.
        let (running, gate) = watch::channel(());
        *self.cleanup() = Some(StartupCleanup {
            jobs: work.into_iter().map(|(job, _)| job).collect(),
            gate: Gate::new(gate),
        });
        let (done, searched) = oneshot::channel();
        tokio::spawn(async move {
            let succeeded = run_cleanup_worker(&options, job).await;
            drop(running);
            // Nobody has to wait for it.
            let _ = done.send(succeeded);
        });
        let searched = searched.map(|searched| searched == Ok(true)).boxed();
        OrphanCleanup { searched }
    }

    /// No search without a limit yet: every job stays to be searched.
    fn search_again(&self, jobs: &[Job]) -> Vec<JobSearch> {
        vec![JobSearch {
            job_ids: jobs.iter().map(|job| job.id.clone()).collect(),
            searched: ready(false).boxed(),
        }]
    }

    /// In a worker of its own, so a disk that still hangs holds up no resumed job.
    fn remove_left_files(&self, left: &[LeftFiles]) -> BoxFuture<'static, bool> {
        let places = |left: &LeftFiles| {
            let folders = left.files.iter().filter_map(fdash_domain::VfsPath::parent);
            folders
                .map(|dir| PartialFilePlace { dir, deep: false })
                .collect()
        };
        let work = left
            .iter()
            .map(|left| (left.job_id.clone(), places(left)))
            .collect();
        match self.cleanup_job("cleanup-left", &work) {
            Some(job) => {
                let options = Arc::clone(&self.options);
                async move { run_cleanup_worker(&options, job).await }.boxed()
            }
            None => ready(false).boxed(),
        }
    }
}
