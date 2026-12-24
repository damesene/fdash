//! No counterpart: what several tests of the plugin services share.

use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::mounts::{MountHandle, MountSource};
use fdash_application::plugins::{
    CrashPolicy, PluginAction, PluginCommandContext, PluginDirectory, PluginHostCoordinator,
    PluginHostCoordinatorDeps, PluginHostLimits, PluginHostOffer, PluginHosts as _, PluginManager,
    PluginManagerDeps,
};
use fdash_application::ports::{
    ByteSource, DiscoveredPlugin, InvokeCommand, PluginGuestAnswer, PluginGuestCall, byte_source,
};
use fdash_application::testing::{
    FakeClock, FakePluginHostPool, InMemoryPluginDiscovery, InMemoryPluginStateRepository,
    RecordingEventPublisher, RecordingLogger, TestTasks, default_answer, run,
};
use fdash_domain::{DomainError, UserIdentity};
use fdash_json::Json;

pub(crate) const IDLE_MS: i64 = 5 * 60_000;

pub(crate) fn offer(capabilities: &[&str]) -> PluginHostOffer {
    PluginHostOffer {
        sdk_versions: vec!["0.1.0".to_owned()],
        capabilities: capabilities.iter().map(|name| (*name).to_owned()).collect(),
    }
}

/// A manager with everything it keeps in memory.
pub(crate) struct Plugins {
    pub(crate) manager: Arc<PluginManager>,
    pub(crate) state: Arc<InMemoryPluginStateRepository>,
    pub(crate) events: Arc<RecordingEventPublisher>,
    pub(crate) logger: Arc<RecordingLogger>,
}

impl Plugins {
    pub(crate) fn new(packages: impl Into<Vec<DiscoveredPlugin>>) -> Self {
        Self::with_state(packages, Arc::default())
    }

    /// The manager is loaded.
    pub(crate) fn with_state(
        packages: impl Into<Vec<DiscoveredPlugin>>,
        state: Arc<InMemoryPluginStateRepository>,
    ) -> Self {
        let events = Arc::new(RecordingEventPublisher::default());
        let logger = Arc::new(RecordingLogger::default());
        let manager = Arc::new(PluginManager::new(PluginManagerDeps {
            discovery: Arc::new(InMemoryPluginDiscovery(packages.into())),
            state: state.clone(),
            events: events.clone(),
            logger: logger.clone(),
            offer: offer(&["commands"]),
            packages: None,
            kv: None,
        }));
        run(manager.load()).unwrap();
        Self {
            manager,
            state,
            events,
            logger,
        }
    }
}

/// A coordinator over hosts played by the test.
pub(crate) struct Hosts {
    pub(crate) clock: Arc<FakeClock>,
    pub(crate) pool: Arc<FakePluginHostPool>,
    pub(crate) tasks: TestTasks,
    pub(crate) coordinator: PluginHostCoordinator,
}

impl Hosts {
    pub(crate) fn new(
        plugins: Arc<dyn PluginDirectory>,
        logger: Arc<RecordingLogger>,
        recycle_above_bytes: Option<u64>,
    ) -> Self {
        Self::with_tasks(plugins, logger, recycle_above_bytes, TestTasks::default())
    }

    /// The background work of the coordinator goes into `tasks`.
    pub(crate) fn with_tasks(
        plugins: Arc<dyn PluginDirectory>,
        logger: Arc<RecordingLogger>,
        recycle_above_bytes: Option<u64>,
        tasks: TestTasks,
    ) -> Self {
        let clock = Arc::new(FakeClock::new(0));
        let pool = Arc::new(FakePluginHostPool::default());
        pool.answer_with(|request| match &request.call {
            PluginGuestCall::InvokeCommand(_) => {
                Ok(PluginGuestAnswer::InvokeCommand(PluginAction::None))
            }
            _ => default_answer(request),
        });
        let coordinator = PluginHostCoordinator::new(PluginHostCoordinatorDeps {
            pool: pool.clone(),
            plugins,
            clock: clock.clone(),
            logger,
            tasks: Arc::new(tasks.clone()),
            offer: offer(&["commands"]),
            limits: PluginHostLimits {
                call_timeout: Duration::from_secs(5),
                open_timeout: Duration::from_secs(30),
                render_timeout: Duration::from_secs(15),
                idle_ms: IDLE_MS,
                crash_policy: CrashPolicy::default(),
                recycle_above_bytes,
            },
        });
        Self {
            clock,
            pool,
            tasks,
            coordinator,
        }
    }

    pub(crate) async fn call(&self, plugin_id: &str) -> Result<PluginGuestAnswer, DomainError> {
        let owner = UserIdentity::owner();
        self.coordinator
            .call_export(plugin_id, ping().into(), &owner)
            .await
    }

    /// Calls the plugin `echo` and lets the background work end.
    pub(crate) fn run_call(&self) -> Result<PluginGuestAnswer, DomainError> {
        let answer = self.tasks.run(self.call("echo"));
        self.tasks.settle();
        answer
    }
}

pub(crate) fn ping() -> InvokeCommand {
    InvokeCommand {
        command_id: "echo.ping".to_owned(),
        context: PluginCommandContext {
            layout: "dual".to_owned(),
            pointer: "fine".to_owned(),
            ..PluginCommandContext::default()
        },
    }
}

/// `details.reason` of a refusal.
pub(crate) fn reason_of<T>(result: &Result<T, DomainError>) -> Option<String> {
    let error = result.as_ref().err()?;
    let reason = error.details.as_ref()?.get("reason")?;
    Some(reason.as_text()?.to_string_lossy().into_owned())
}

/// `details.retryAfterMs` of a refusal.
pub(crate) fn retry_after<T>(result: &Result<T, DomainError>) -> Option<f64> {
    let details = result.as_ref().err()?.details.as_ref()?;
    details.get("retryAfterMs").and_then(Json::as_number)
}

/// A source no test reads.
#[derive(Debug)]
struct NoSource;

#[async_trait]
impl MountSource for NoSource {
    async fn read(&self, _: u64, _: u64) -> Result<ByteSource, DomainError> {
        Ok(byte_source(Bytes::new()))
    }
}

pub(crate) fn test_mount() -> MountHandle {
    let source = Arc::new(NoSource);
    MountHandle { id: 1, source }
}
