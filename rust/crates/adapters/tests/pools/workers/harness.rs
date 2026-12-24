//! A pool whose worker processes the test plays over links in memory.

use std::collections::HashSet;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use async_trait::async_trait;
use fdash_adapters::process::{
    OrphanWorkers, ProcessWorkerPool, WorkerLimits, WorkerPluginOptions, WorkerPoolOptions,
    WorkerRoots,
};
use fdash_application::ports::{
    NoRecordedSteps, ProcessLauncher, Program, StartedWorker, VfsProvider, WorkerEvent,
    WorkerPool as _, WorkerStartRequest,
};
use fdash_application::testing::{
    FakeClock, InMemoryRootRegistry, InMemoryVfs, RecordingLogger, test_path,
};
use fdash_contracts::{Contract as _, WorkerRoot};
use fdash_domain::{
    ConflictPolicy, Job, JobId, NewJob, Operation, Plan, PlanId, PlanOrigin, RootId, UserId,
    create_plan_job,
};
use fdash_json::Json;

use crate::fake_process::{FakeLauncher, FakeProcess, settle};

pub(crate) const PARTIAL: &str =
    r#"{"rootId":"media","segments":["out",".fdash-partial-job-1-1"]}"#;

/// Knows the root `media` only.
#[derive(Debug)]
pub(crate) struct MediaRoot;

impl WorkerRoots for MediaRoot {
    fn describe(&self, id: &RootId) -> Option<WorkerRoot> {
        let root = concat!(
            r#"{"id":"media","capabilities":{"writable":true,"caseSensitive":true,"#,
            r#""supportsSymlinks":true,"supportsPosixPermissions":true},"#,
            r#""provider":{"type":"local","osPath":"/data/media"}}"#
        );
        let root = WorkerRoot::parse(Json::parse(root).expect("JSON")).expect("a root");
        (id.as_str() == "media").then_some(root)
    }
}

/// A process with the id 111 is left of `job-1`.
#[derive(Debug, Default)]
pub(crate) struct OneOrphan {
    gone: AtomicBool,
    /// It hangs in the kernel: a kill does not end it.
    pub stuck: AtomicBool,
}

#[async_trait]
impl OrphanWorkers for OneOrphan {
    async fn kill_workers(&self, jobs: HashSet<JobId>) -> Vec<u32> {
        let left = JobId::parse("job-1").expect("an id");
        let is_there = !self.gone.load(Ordering::SeqCst) && jobs.contains(&left);
        if !self.stuck.load(Ordering::SeqCst) {
            self.gone.store(true, Ordering::SeqCst);
        }
        is_there.then_some(111).into_iter().collect()
    }
}

pub(crate) struct Setup {
    pub pool: ProcessWorkerPool,
    pub media: Arc<InMemoryVfs>,
    pub logger: Arc<RecordingLogger>,
    pub launcher: FakeLauncher,
    pub orphan: Arc<OneOrphan>,
    pub job: Job,
}

pub(crate) fn media() -> Arc<InMemoryVfs> {
    let clock = Arc::new(FakeClock::new(1));
    let media = InMemoryVfs::new(&test_path("/media"), clock);
    media.seed_file("/a.txt", "a").seed_dir("/out");
    Arc::new(media)
}

pub(crate) fn options(
    launcher: Arc<dyn ProcessLauncher>,
    roots: InMemoryRootRegistry,
    logger: Arc<RecordingLogger>,
) -> WorkerPoolOptions {
    WorkerPoolOptions {
        launcher,
        worker: Program::Executable("/app/worker".to_owned()),
        env: vec![("TZ".to_owned(), "UTC".to_owned())],
        worker_roots: Arc::new(MediaRoot),
        roots: Arc::new(roots),
        logger,
        clock: Arc::new(FakeClock::new(1)),
        limits: WorkerLimits::default(),
        verify_cross_device_move_with_checksum: false,
        synchronous_file_calls: true,
        orphans: Some(Arc::new(OneOrphan::default())),
        plugins: None,
    }
}

pub(crate) fn plan_job(id: &str, operations: Vec<Operation>) -> Job {
    let plan = Plan {
        id: PlanId::parse(id).expect("an id"),
        title: "Copy".into(),
        origin: PlanOrigin::Core,
        operations,
        conflict_policy: ConflictPolicy::Ask,
    };
    create_plan_job(new_job(id), Arc::new(plan), None)
}

pub(crate) fn new_job(id: &str) -> NewJob {
    NewJob {
        id: JobId::parse(id).expect("an id"),
        owner_id: UserId::owner(),
        now: 1,
    }
}

pub(crate) fn copy() -> Operation {
    Operation::Copy {
        from: test_path("/media/a.txt"),
        to: test_path("/media/out/a.txt"),
    }
}

pub(crate) fn request(job: &Job) -> WorkerStartRequest {
    WorkerStartRequest {
        job: job.clone(),
        recorded_steps: Arc::new(NoRecordedSteps),
        plugin_task: None,
        plan_plugins: None,
        download: None,
    }
}

impl Setup {
    pub(crate) fn new() -> Self {
        Self::with(None, None)
    }

    pub(crate) fn with_plugins(plugins: WorkerPluginOptions) -> Self {
        Self::with(Some(plugins), None)
    }

    /// `provider` serves the root instead of the files in memory.
    pub(crate) fn with_provider(provider: Arc<dyn VfsProvider>) -> Self {
        Self::with(None, Some(provider))
    }

    fn with(plugins: Option<WorkerPluginOptions>, provider: Option<Arc<dyn VfsProvider>>) -> Self {
        let media = media();
        let mut roots = InMemoryRootRegistry::new([Arc::clone(&media)]);
        if let Some(provider) = provider {
            roots = roots.with_provider(provider);
        }
        let logger = Arc::new(RecordingLogger::default());
        let launcher = FakeLauncher::default();
        let orphan = Arc::new(OneOrphan::default());
        let options = options(Arc::new(launcher.clone()), roots, Arc::clone(&logger));
        Self {
            pool: ProcessWorkerPool::new(WorkerPoolOptions {
                plugins,
                orphans: Some(Arc::clone(&orphan) as _),
                ..options
            }),
            media,
            logger,
            launcher,
            orphan,
            job: plan_job("job-1", vec![copy()]),
        }
    }

    pub(crate) fn start(&self) -> Worker {
        self.start_request(request(&self.job))
    }

    pub(crate) fn start_request(&self, request: WorkerStartRequest) -> Worker {
        let started = self.pool.start(request).expect("the job starts");
        let process = self.launcher.processes.all().pop();
        Worker {
            started,
            process: process.expect("a process"),
        }
    }
}

/// A started job with its last started process.
pub(crate) struct Worker {
    pub started: StartedWorker,
    pub process: Arc<FakeProcess>,
}

impl Worker {
    /// What the pool reported since the last call, once nothing moves any more.
    pub(crate) async fn events(&mut self) -> Vec<WorkerEvent> {
        settle().await;
        std::iter::from_fn(|| self.started.events.try_recv().ok()).collect()
    }
}
