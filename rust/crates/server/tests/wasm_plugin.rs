//! Counterpart of the WebAssembly part of `apps/server/src/plugins/plugin-hosts.process.test.ts`: the committed
//! test plugin in a process of this executable, started by the pool of plugin hosts.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    reason = "a test starts processes and fails with a panic"
)]

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use fdash_adapters::plugins::{
    ChildPluginHostPool, PluginHostPoolOptions, WasmProgram, plugin_args,
};
use fdash_adapters::process::{ChildProcessLauncher, SandboxHello};
use fdash_application::plugins::{PluginAction, PluginCommandContext, PluginRuntime, PluginStore};
use fdash_application::ports::{
    ExitStatus, InvokeCommand, LinkEvent, PluginHostEvent, PluginHostExitReason, PluginHostPool,
    PluginHostSpec, ProcessLauncher as _, ProcessSpec, Program,
};
use fdash_application::testing::{
    InMemoryPluginKvStore, InMemoryPluginSettingsRepository, Recording, RecordingLogger,
};
use fdash_domain::{DomainError, UserIdentity};
use fdash_json::{Json, WireText};

struct Hosts {
    pool: ChildPluginHostPool,
    events: Recording<PluginHostEvent>,
}

fn hosts(max_megabytes: u64) -> Hosts {
    let variables = std::env::vars_os().collect();
    let (kv, settings) = (
        InMemoryPluginKvStore::default(),
        InMemoryPluginSettingsRepository::default(),
    );
    let store = PluginStore::new(Arc::new(kv), Arc::new(settings));
    let pool = ChildPluginHostPool::new(PluginHostPoolOptions {
        launcher: Arc::new(ChildProcessLauncher::new("no-node-here".into(), variables)),
        host_entry: "/no/host.js".to_owned(),
        wasm: Some(WasmProgram {
            executable: env!("CARGO_BIN_EXE_fdash-server").to_owned(),
            max_megabytes,
        }),
        runtime_args: Vec::new(),
        host_read_paths: Vec::new(),
        hello: SandboxHello {
            host_version: "1.2.3".to_owned(),
            sdk_versions: vec!["0.1.0".to_owned()],
            capabilities: vec!["commands".to_owned(), "tasks".to_owned()],
        },
        logger: Arc::new(RecordingLogger::default()),
        store: Arc::new(store),
        handshake_timeout: Duration::from_secs(60),
        stop_grace: Duration::from_secs(2),
        trusted_worker_plugins: Vec::new(),
        owner: None,
    });
    let events = Recording::default();
    let heard = events.clone();
    pool.on_event(Arc::new(move |event| heard.push(event)));
    Hosts { pool, events }
}

fn plugin() -> PluginHostSpec {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tooling/wasm-test-plugin");
    PluginHostSpec {
        plugin_id: "test".to_owned(),
        version: "1.0.0".to_owned(),
        location: folder.to_str().expect("a readable path").to_owned(),
        server_entry: "plugin.wasm".to_owned(),
        runtime: PluginRuntime::Wasm,
    }
}

impl Hosts {
    async fn command(&self, name: &str, limit: Duration) -> Result<PluginAction, DomainError> {
        let command = InvokeCommand {
            command_id: format!("test.{name}"),
            context: PluginCommandContext::default(),
        };
        let pool: &(dyn PluginHostPool + 'static) = &self.pool;
        pool.call("test", command, UserIdentity::owner(), limit)
            .await
    }

    fn ended(&self) -> Vec<PluginHostExitReason> {
        let events = self.events.all().into_iter();
        let reasons = events.filter_map(|event| match event {
            PluginHostEvent::Exited { reason, .. } => Some(reason),
            PluginHostEvent::Log { .. } => None,
        });
        reasons.collect()
    }
}

const PATIENCE: Duration = Duration::from_secs(60);

/// `details.reason` of an error.
fn reason<T: std::fmt::Debug>(result: Result<T, DomainError>) -> String {
    let details = result.expect_err("the call fails").details;
    let details = details.expect("details");
    let reason = details.get("reason").and_then(Json::as_text);
    reason.map_or_default(|reason| WireText::to_string_lossy(reason).into_owned())
}

#[tokio::test]
async fn a_plugin_runs_without_node_and_ends_when_it_is_released() {
    let hosts = hosts(64);
    hosts.pool.activate(&plugin()).await.expect("it starts");
    let shown = hosts.command("echo", PATIENCE).await.expect("an answer");
    let PluginAction::ShowMessage { text, .. } = shown else {
        panic!("{shown:?}");
    };
    assert_eq!(text.to_string_lossy(), "selected 0");
    let memory = hosts.pool.memory_usage("test").await;
    assert!(memory.is_some_and(|bytes| bytes > 1 << 20), "{memory:?}");
    hosts.pool.release("test").await;
    assert_eq!(hosts.ended(), [PluginHostExitReason::Stopped]);
}

#[tokio::test]
async fn a_panic_ends_the_process_as_a_crash() {
    let hosts = hosts(64);
    hosts.pool.activate(&plugin()).await.expect("it starts");
    assert_eq!(reason(hosts.command("crash", PATIENCE).await), "crashed");
    assert_eq!(hosts.ended(), [PluginHostExitReason::Crashed]);
    hosts
        .pool
        .activate(&plugin())
        .await
        .expect("it starts again");
}

/// Nobody kills it here: it ends itself, also when the plugin never gives its thread back.
#[test]
fn a_plugin_in_an_endless_loop_ends_with_its_link() {
    let plugin = plugin();
    let mut args = plugin_args(&plugin.plugin_id, &plugin.location, &plugin.server_entry);
    args.push("--wasm-memory-megabytes=64".to_owned());
    let launcher = ChildProcessLauncher::new("no-node-here".into(), std::env::vars_os().collect());
    let mut started = launcher
        .spawn(&ProcessSpec {
            program: Program::Executable(env!("CARGO_BIN_EXE_fdash-server").to_owned()),
            args,
            env: Vec::new(),
            same_group: false,
        })
        .expect("it starts");
    let mut next = || started.events.blocking_recv();
    let call = |id: u32, method: &str, params: &str| {
        let head = format!(r#"{{"jsonrpc":"2.0","id":{id},"method":"{method}""#);
        started
            .process
            .send(format!(r#"{head},"params":{params}}}"#));
    };
    call(
        1,
        "lifecycle.hello",
        r#"{"hello":{"hostVersion":"1","sdkVersions":["0.1.0"],"capabilities":[],"context":"host","pluginId":"test"}}"#,
    );
    assert!(matches!(next(), Some(LinkEvent::Message(..))));
    call(
        2,
        "commands.invoke",
        r#"{"call":{"id":2,"caller":{"userId":"owner","displayName":"Owner"}},"request":{"commandId":"test.hang","selection":[],"layout":"dual","pointer":"fine"}}"#,
    );
    std::thread::sleep(Duration::from_millis(200));
    started.process.close();
    assert!(matches!(next(), Some(LinkEvent::Disconnected)));
    let ended = next();
    assert!(
        matches!(ended, Some(LinkEvent::Exited(ExitStatus::Code(0)))),
        "{ended:?}"
    );
}

#[tokio::test]
async fn a_plugin_that_needs_more_than_the_limit_does_not_start() {
    let hosts = hosts(1);
    let refused = format!("{:?}", hosts.pool.activate(&plugin()).await);
    assert!(
        refused.contains("more memory than its limit of 1 MB"),
        "{refused}"
    );
}
