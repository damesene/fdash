//! A pool whose plugins the test plays.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use async_trait::async_trait;
use fdash_adapters::plugins::{ChildPluginHostPool, PluginHostPoolOptions};
use fdash_adapters::process::SandboxHello;
use fdash_application::plugins::{
    PluginAction, PluginCommandContext, PluginRuntime, PluginStoreAccess, PluginStoreCaller,
    PluginStoreRequest,
};
use fdash_application::ports::{
    GuestExport, InvokeCommand, LinkEvent, PluginHostEvent, PluginHostPool, PluginHostSpec,
    ProcessLauncher, ProcessSpec, StartedProcess,
};
use fdash_application::testing::{Recording, RecordingLogger};
use fdash_domain::{DomainError, UserIdentity};
use fdash_json::{Json, JsonObject};

use crate::fake_process::{FakeLauncher, FakeProcess, settle};

/// What a plugin does with a message of the core.
type Plugin = Arc<dyn Fn(&Arc<FakeProcess>, &JsonObject) + Send + Sync>;

pub(super) fn text(object: &JsonObject, name: &str) -> String {
    match object.get(name) {
        Some(Json::Text(text)) => text.to_string_lossy().into_owned(),
        _ => String::new(),
    }
}

pub(super) fn object<'a>(object: &'a JsonObject, name: &str) -> &'a JsonObject {
    let Some(Json::Object(field)) = object.get(name) else {
        panic!("no {name} in {object:?}");
    };
    field
}

/// A field as JSON text; empty when it is missing.
pub(super) fn json(object: &JsonObject, name: &str) -> String {
    object.get(name).map_or_default(Json::to_text)
}

pub(super) fn answer(host: &FakeProcess, message: &JsonObject, result: &str) {
    let id = json(message, "id");
    host.say(&format!(
        r#"{{"jsonrpc":"2.0","id":{id},"result":{result}}}"#
    ));
}

/// Shows a text in the log of the core.
pub(super) fn log(host: &FakeProcess, message: &str) {
    let message = Json::from(message).to_text();
    host.say(&format!(
        r#"{{"jsonrpc":"2.0","method":"log.write","params":{{"level":"info","message":{message}}}}}"#
    ));
}

/// Answers the handshake and the lifecycle calls, and shows the id of a command as a message, except
/// for `silent`, which it never answers.
pub(super) fn well_behaved(host: &Arc<FakeProcess>, message: &JsonObject) {
    match &*text(message, "method") {
        "lifecycle.hello" => answer(
            host,
            message,
            r#"{"sdkVersion":"0.1.0","requires":[],"uses":[]}"#,
        ),
        "lifecycle.activate" | "lifecycle.deactivate" => answer(host, message, "null"),
        "commands.invoke" => {
            let id = text(object(object(message, "params"), "request"), "commandId");
            if id != "silent" {
                let shown =
                    format!(r#"{{"tag":"showMessage","val":{{"level":"info","text":"{id}"}}}}"#);
                answer(host, message, &shown);
            }
        }
        _ => {}
    }
}

#[derive(Clone)]
struct PluginLauncher {
    launcher: FakeLauncher,
    plugin: Plugin,
}

impl std::fmt::Debug for PluginLauncher {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        self.launcher.fmt(formatter)
    }
}

impl ProcessLauncher for PluginLauncher {
    fn spawn(&self, spec: &ProcessSpec) -> Result<StartedProcess, DomainError> {
        let started = self.launcher.spawn(spec)?;
        let host = self.launcher.processes.all().pop().expect("a process");
        host.obedient.store(true, Ordering::SeqCst);
        let plugin = Arc::clone(&self.plugin);
        tokio::spawn(async move {
            let mut events = host.listen();
            while let Some(event) = events.recv().await {
                match event {
                    LinkEvent::Message(Json::Object(message), _) => plugin(&host, &message),
                    LinkEvent::Stream(stream) => host.keep_stream(stream),
                    _ => {}
                }
            }
        });
        Ok(started)
    }
}

/// Answers every request with `{"n":1}`, but never one for the key `stuck`, and after a second for `late`.
#[derive(Debug, Default, Clone)]
pub(super) struct Store(pub Recording<(PluginStoreCaller, PluginStoreRequest)>);

#[async_trait]
impl PluginStoreAccess for Store {
    async fn handle(
        &self,
        caller: &PluginStoreCaller,
        request: PluginStoreRequest,
    ) -> Result<Option<Json>, DomainError> {
        let key = match &request {
            PluginStoreRequest::KvGet { key, .. } => key.to_string_lossy().into_owned(),
            _ => String::new(),
        };
        self.0.push((caller.clone(), request));
        match &*key {
            "stuck" => std::future::pending().await,
            "late" => tokio::time::sleep(Duration::from_secs(1)).await,
            _ => {}
        }
        Ok(Some(Json::parse(r#"{"n":1}"#).expect("JSON")))
    }
}

pub(super) struct Hosts {
    pub pool: ChildPluginHostPool,
    pub launcher: FakeLauncher,
    pub events: Recording<PluginHostEvent>,
    pub logger: Arc<RecordingLogger>,
    pub store: Store,
}

pub(super) fn options(
    launcher: Arc<dyn ProcessLauncher>,
    store: Store,
    logger: Arc<RecordingLogger>,
) -> PluginHostPoolOptions {
    PluginHostPoolOptions {
        launcher,
        host_entry: "/app/apps/plugin-host/dist/main.js".to_owned(),
        wasm: None,
        runtime_args: Vec::new(),
        host_read_paths: vec!["/app".to_owned()],
        hello: SandboxHello {
            host_version: "1.2.3".to_owned(),
            sdk_versions: vec!["0.1.0".to_owned()],
            capabilities: vec!["commands".to_owned()],
        },
        logger,
        store: Arc::new(store),
        handshake_timeout: Duration::from_secs(10),
        stop_grace: Duration::from_secs(2),
        trusted_worker_plugins: Vec::new(),
        owner: None,
    }
}

/// Collects the events of a pool.
pub(super) fn listen(pool: &ChildPluginHostPool) -> Recording<PluginHostEvent> {
    let events = Recording::default();
    let heard = events.clone();
    pool.on_event(Arc::new(move |event| heard.push(event)));
    events
}

impl Hosts {
    pub(super) fn new() -> Self {
        Self::with(well_behaved)
    }

    pub(super) fn with(
        plugin: impl Fn(&Arc<FakeProcess>, &JsonObject) + Send + Sync + 'static,
    ) -> Self {
        Self::with_options(plugin, |options| options)
    }

    pub(super) fn with_options(
        plugin: impl Fn(&Arc<FakeProcess>, &JsonObject) + Send + Sync + 'static,
        change: impl FnOnce(PluginHostPoolOptions) -> PluginHostPoolOptions,
    ) -> Self {
        let launcher = FakeLauncher::default();
        let plugins = PluginLauncher {
            launcher: launcher.clone(),
            plugin: Arc::new(plugin),
        };
        let (store, logger) = (Store::default(), Arc::new(RecordingLogger::default()));
        let options = options(Arc::new(plugins), store.clone(), Arc::clone(&logger));
        let pool = ChildPluginHostPool::new(change(options));
        Self {
            events: listen(&pool),
            pool,
            launcher,
            logger,
            store,
        }
    }

    /// The host of the last started plugin.
    pub(super) fn host(&self) -> Arc<FakeProcess> {
        self.launcher.processes.all().pop().expect("a host")
    }

    pub(super) async fn call<E: GuestExport>(&self, export: E) -> Result<E::Answer, DomainError> {
        call(&self.pool, export).await
    }

    pub(super) async fn command(&self, id: &str) -> Result<PluginAction, DomainError> {
        self.call(command(id)).await
    }

    pub(super) async fn events(&self) -> Vec<PluginHostEvent> {
        settle().await;
        self.events.all()
    }
}

pub(super) fn command(id: &str) -> InvokeCommand {
    InvokeCommand {
        command_id: id.to_owned(),
        context: PluginCommandContext::default(),
    }
}

pub(super) async fn call<E: GuestExport>(
    pool: &(dyn PluginHostPool + 'static),
    export: E,
) -> Result<E::Answer, DomainError> {
    call_within(pool, export, Duration::from_secs(5)).await
}

pub(super) async fn call_within<E: GuestExport>(
    pool: &(dyn PluginHostPool + 'static),
    export: E,
    limit: Duration,
) -> Result<E::Answer, DomainError> {
    pool.call("echo", export, UserIdentity::owner(), limit)
        .await
}

pub(super) fn spec(plugin_id: &str, location: &str) -> PluginHostSpec {
    PluginHostSpec {
        plugin_id: plugin_id.to_owned(),
        version: "1.0.0".to_owned(),
        location: location.to_owned(),
        server_entry: "dist/server.js".to_owned(),
        runtime: PluginRuntime::Js,
    }
}

pub(super) fn echo() -> PluginHostSpec {
    spec("echo", "/app/plugins/echo")
}

/// `details.reason` of an error.
pub(super) fn reason<T: std::fmt::Debug>(result: Result<T, DomainError>) -> String {
    let details = result.expect_err("the call fails").details;
    text(&details.expect("details"), "reason")
}
