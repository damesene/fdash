//! A pool whose worker processes the test plays over links in memory.

use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use fdash_adapters::process::{
    OrphanWorkers, ProcessWorkerPool, WorkerLimits, WorkerPluginOptions, WorkerPoolOptions,
    WorkerRoots,
};
use fdash_application::ports::{
    ExitStatus, KillSignal, LinkEvent, LinkEvents, ManagedProcess, MessageTransport,
    NoRecordedSteps, OutgoingStream, ProcessLauncher, ProcessSpec, Program, StartedProcess,
    StartedWorker, VfsProvider, WorkerEvent, WorkerPool as _, WorkerStartRequest,
};
use fdash_application::testing::{
    FakeClock, InMemoryRootRegistry, InMemoryTransport, InMemoryVfs, Recording, RecordingLogger,
    test_path, transport_pair,
};
use fdash_contracts::{Contract as _, WORKER_PROTOCOL_VERSION, WorkerRoot};
use fdash_domain::{
    ConflictPolicy, DomainError, Job, JobId, NewJob, Operation, Plan, PlanId, PlanOrigin, RootId,
    UserId, create_plan_job,
};
use fdash_json::Json;
use tokio::sync::mpsc::{self, UnboundedSender};

pub(crate) const PARTIAL: &str =
    r#"{"rootId":"media","segments":["out",".fdash-partial-job-1-1"]}"#;

/// Lets every task run until all of them wait. The clock stands still meanwhile.
pub(crate) async fn settle() {
    for _ in 0..100 {
        tokio::task::yield_now().await;
    }
}

pub(crate) async fn advance(time: Duration) {
    tokio::time::advance(time).await;
    settle().await;
}

pub(crate) fn seconds(seconds: u64) -> Duration {
    Duration::from_secs(seconds)
}

/// A worker process played by the test.
#[derive(Debug)]
pub(crate) struct FakeProcess {
    server: InMemoryTransport,
    worker: InMemoryTransport,
    from_server: Mutex<LinkEvents>,
    pub signals: Recording<KillSignal>,
    /// A process stuck in the kernel (a hung mount): signals do not end it.
    pub stuck: Mutex<bool>,
    exit: Mutex<Option<UnboundedSender<ExitStatus>>>,
}

impl FakeProcess {
    fn start() -> (Arc<Self>, LinkEvents) {
        let [(server, mut to_pool), (worker, from_server)] = transport_pair();
        let (events, pool_events) = mpsc::unbounded_channel();
        let (exit, mut exited) = mpsc::unbounded_channel();
        // What a real process does: the exit is told after everything it had sent.
        tokio::spawn(async move {
            while let Some(event) = to_pool.recv().await {
                let is_last = matches!(event, LinkEvent::Disconnected);
                drop(events.send(event));
                if is_last {
                    break;
                }
            }
            if let Some(status) = exited.recv().await {
                drop(events.send(LinkEvent::Exited(status)));
            }
        });
        let process = Arc::new(Self {
            server,
            worker,
            from_server: Mutex::new(from_server),
            signals: Recording::default(),
            stuck: Mutex::new(false),
            exit: Mutex::new(Some(exit)),
        });
        (process, pool_events)
    }

    /// The worker sends a message.
    pub(crate) fn say(&self, message: &str) {
        self.worker.send(message.to_owned());
    }

    pub(crate) fn ready(&self) {
        self.say(&ready(WORKER_PROTOCOL_VERSION));
    }

    pub(crate) fn open_stream(&self) -> Box<dyn OutgoingStream> {
        self.worker.open_stream()
    }

    /// What reached the worker since the last call.
    pub(crate) fn received(&self) -> Vec<LinkEvent> {
        let mut events = self.from_server.lock().expect("no other test uses it");
        std::iter::from_fn(|| events.try_recv().ok()).collect()
    }

    /// The messages among them, as text.
    pub(crate) fn messages(&self) -> Vec<String> {
        let message = |event| match event {
            LinkEvent::Message(message) => Some(message.to_text()),
            _ => None,
        };
        self.received().into_iter().filter_map(message).collect()
    }

    pub(crate) fn exit(&self, status: ExitStatus) {
        let exit = self.exit.lock().expect("no other test uses it").take();
        if let Some(exit) = exit {
            drop(exit.send(status));
            self.server.close();
        }
    }
}

pub(crate) fn ready(version: u64) -> String {
    format!(r#"{{"type":"ready","protocolVersion":{version}}}"#)
}

impl MessageTransport for FakeProcess {
    fn send(&self, message: String) -> bool {
        self.server.send(message)
    }

    fn open_stream(&self) -> Box<dyn OutgoingStream> {
        self.server.open_stream()
    }

    fn close(&self) {
        self.server.close();
    }
}

impl ManagedProcess for FakeProcess {
    fn pid(&self) -> u32 {
        4242
    }

    fn kill(&self, signal: KillSignal) {
        self.signals.push(signal);
        if signal == KillSignal::Kill && !*self.stuck.lock().expect("no other test uses it") {
            self.exit(ExitStatus::Signal("SIGKILL".to_owned()));
        }
    }
}

#[derive(Debug, Default, Clone)]
pub(crate) struct FakeLauncher {
    pub specs: Recording<ProcessSpec>,
    pub processes: Recording<Arc<FakeProcess>>,
}

impl ProcessLauncher for FakeLauncher {
    fn spawn(&self, spec: &ProcessSpec) -> Result<StartedProcess, DomainError> {
        let (process, events) = FakeProcess::start();
        self.specs.push(spec.clone());
        self.processes.push(Arc::clone(&process));
        Ok(StartedProcess { process, events })
    }
}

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
struct OneOrphan;

#[async_trait]
impl OrphanWorkers for OneOrphan {
    async fn kill_workers(&self, jobs: HashSet<JobId>) -> Vec<u32> {
        let left = JobId::parse("job-1").expect("an id");
        jobs.contains(&left).then_some(111).into_iter().collect()
    }
}

pub(crate) struct Setup {
    pub pool: ProcessWorkerPool,
    pub media: Arc<InMemoryVfs>,
    pub logger: Arc<RecordingLogger>,
    pub launcher: FakeLauncher,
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
        orphans: Some(Arc::new(OneOrphan)),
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
        let options = options(Arc::new(launcher.clone()), roots, Arc::clone(&logger));
        Self {
            pool: ProcessWorkerPool::new(WorkerPoolOptions { plugins, ..options }),
            media,
            logger,
            launcher,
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

/// Asserts that an event looks like the pattern.
macro_rules! assert_event {
    ($event:expr, $pattern:pat $(if $guard:expr)?) => {
        match &$event {
            event => assert!(matches!(event, Some($pattern) $(if $guard)?), "{event:?}"),
        }
    };
}
pub(crate) use assert_event;
