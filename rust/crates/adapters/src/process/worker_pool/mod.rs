//! The worker processes of jobs: one for each job, started, supervised and ended.

mod announced_partials;
mod cleanup_worker;
mod cleanups;
mod compiled_forms;
mod download_stream;
mod handle;
mod leftover_workers;
mod messages;
mod options;
mod plugin_jobs;
mod recorded_steps;
mod start_job;
mod stop;
mod supervised_worker;
mod text_scanner;
mod turns;
mod waiting_worker;
mod write_files;

use std::collections::HashSet;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::ports::{
    JobSearch, LeftFiles, OrphanCleanup, ProcessSpec, StartedProcess, StartedWorker, WorkerPool,
    WorkerStartRequest,
};
use fdash_contracts::WorkerRoot;
use fdash_domain::{DomainError, Job, RootId, VfsPath};
use fdash_json::Json;
use futures_util::FutureExt as _;
use futures_util::future::BoxFuture;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

pub use text_scanner::ProcessTextScanner;

pub use options::{
    SandboxHello, WorkerLimits, WorkerPluginOptions, WorkerPoolOptions, WorkerRoots,
    heartbeat_interval_for,
};

use cleanup_worker::{cleanup_job, run_cleanup_worker};
use cleanups::{CleanupWork, Cleanups, SearchGroup, search_of, second_search_of};
use compiled_forms::{CompiledForms, Uncompiled};
use handle::worker_channel;
use leftover_workers::LeftoverWorkers;
use start_job::roots_of;
use supervised_worker::SupervisedWorker;
use turns::{Turn, Turns};
use waiting_worker::{Gate, start_when_open};

/// Marks a worker's command line so orphans are found by job id, never by PID alone.
pub const WORKER_JOB_ARG: &str = "--fdash-job=";

/// What the ids of cleanup workers begin with, which stand in their command lines like those of jobs.
pub const CLEANUP_ID: &str = "cleanup";

/// How many second searches run at a time: a small NAS has to serve its users meanwhile.
const MAX_SECOND_SEARCHES: usize = 2;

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
    searches: Turns,
    leftovers: Arc<LeftoverWorkers>,
}

impl ProcessWorkerPool {
    pub fn new(options: WorkerPoolOptions) -> Self {
        let (orphans, logger) = (options.orphans.clone(), Arc::clone(&options.logger));
        Self {
            options: Arc::new(options),
            cleanups: Cleanups::default(),
            searches: Turns::new(MAX_SECOND_SEARCHES),
            leftovers: Arc::new(LeftoverWorkers::new(orphans, logger)),
        }
    }

    /// Scans text files in workers of the same kind.
    pub fn text_scanner(&self) -> ProcessTextScanner {
        ProcessTextScanner::new(Arc::clone(&self.options))
    }

    /// Returns when the cleanup workers have ended (for tests and an orderly shutdown).
    pub async fn cleanup_done(&self) {
        Gate::all_opened(self.cleanups.all_gates()).await;
    }

    /// Removes partial files in a cleanup worker, whether or not somebody waits for the answer, which
    /// is whether it did all of `work`; `None` when there is nothing it could reach. A job of `work`
    /// starts no worker meanwhile, also while the cleanup still waits for its `turn`.
    fn remove_partials(
        &self,
        name: &str,
        work: &[CleanupWork],
        turn: Option<oneshot::Receiver<Turn>>,
    ) -> Option<JoinHandle<bool>> {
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
        let id = format!("{CLEANUP_ID}{name}-{}", self.options.clock.now());
        let job = cleanup_job(id, roots, work);
        let options = Arc::clone(&self.options);
        let leftovers = Arc::clone(&self.leftovers);
        // Dropped when the task ends, however it does: that opens the gate.
        let running = self
            .cleanups
            .hold(work.iter().map(|work| work.job_id.clone()));
        Some(tokio::spawn(async move {
            let _running = running;
            let _turn = match turn {
                Some(turn) => turn.await.ok(),
                None => None,
            };
            let is_done = run_cleanup_worker(&options, job).await;
            leftovers.look_again().await;
            is_done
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
        let wasm = self.options.plugins.as_ref();
        let uncompiled = Uncompiled::of(&request, wasm.and_then(|plugins| plugins.wasm.as_ref()));
        let worker = SupervisedWorker::new(Arc::clone(&self.options), request, roots, link);
        let job = worker.job_id().clone();
        let gates = self.cleanups.gates_of(&job);
        if gates.is_empty() && !self.leftovers.may_have(&job) && uncompiled.is_none() {
            let process = worker.spawn()?;
            tokio::spawn(worker.supervise(process));
        } else {
            let leftovers = Arc::clone(&self.leftovers);
            let opened = async move {
                Gate::all_opened(gates).await;
                leftovers.gone(&job).await;
                match uncompiled {
                    Some(uncompiled) => uncompiled.compiled().await,
                    None => Ok(CompiledForms::new()),
                }
            };
            tokio::spawn(start_when_open(opened, worker));
        }
        Ok(started)
    }

    async fn cleanup_orphans(&self, jobs: &[Job]) -> OrphanCleanup {
        if !jobs.is_empty() {
            let ids = jobs.iter().map(|job| job.id.clone()).collect();
            self.leftovers.kill(ids).await;
        }
        let search = self.remove_partials("", &search_of(jobs), None);
        OrphanCleanup {
            searched: ended_well(search).boxed(),
        }
    }

    /// One worker for all jobs that use the same roots, so a disk that hangs stops no other search for
    /// good.
    fn search_again(&self, jobs: &[Job]) -> Vec<JobSearch> {
        let groups = second_search_of(jobs, |root| self.is_configured(root));
        let searches = (0..).zip(groups).map(|(index, group): (u32, _)| {
            let SearchGroup { roots, work } = group;
            // Without a root there is nothing to look at, so nothing to wait for.
            let turn = (!roots.is_empty()).then(|| self.searches.ask(roots));
            let search = self.remove_partials(&format!("-again-{index}"), &work, turn);
            JobSearch {
                job_ids: work.into_iter().map(|work| work.job_id).collect(),
                searched: ended_well(search).boxed(),
            }
        });
        searches.collect()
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
        ended_well(self.remove_partials("-left", &work, None)).boxed()
    }
}
