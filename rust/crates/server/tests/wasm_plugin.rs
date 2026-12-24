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
    COMPILER_ARGUMENT, ChildPluginHostPool, CompileFor, CompiledPlugins, PluginCompiler as _,
    PluginHostPoolOptions, WasmPlugins, WasmProgram, plugin_args,
};
use fdash_adapters::process::{ChildProcessLauncher, SandboxHello};
use fdash_application::plugins::{PluginAction, PluginCommandContext, PluginRuntime, PluginStore};
use fdash_application::ports::{
    ExitStatus, InvokeCommand, LinkEvent, PluginHostEvent, PluginHostExitReason, PluginHostPool,
    PluginHostSpec, ProcessLauncher as _, ProcessSpec, Program, StartedProcess,
};
use fdash_application::testing::{
    InMemoryPluginKvStore, InMemoryPluginSettingsRepository, Recording, RecordingLogger,
};
use fdash_contracts::{CompileRequest, CompiledPlugin, Wire as _};
use fdash_domain::{DomainError, UserIdentity};
use fdash_json::{Json, WireText};
use fdash_os::process::resident_bytes;
use tempfile::TempDir;

struct Hosts {
    /// The compiled plugins are in `compiled`.
    folder: TempDir,
    compiler: Arc<CompiledPlugins>,
    pool: ChildPluginHostPool,
    events: Recording<PluginHostEvent>,
}

const EXECUTABLE: &str = env!("CARGO_BIN_EXE_fdash-server");

fn launcher() -> ChildProcessLauncher {
    ChildProcessLauncher::new("no-node-here".into(), std::env::vars_os().collect())
}

fn process(args: Vec<String>) -> ProcessSpec {
    ProcessSpec {
        program: Program::Executable(EXECUTABLE.to_owned()),
        args,
        env: Vec::new(),
        same_group: false,
    }
}

fn hosts(max_megabytes: u64) -> Hosts {
    let folder = TempDir::new().expect("a folder");
    let launcher = Arc::new(launcher());
    let logger = Arc::new(RecordingLogger::default());
    let compiler = Arc::new(CompiledPlugins::new(
        launcher.clone(),
        EXECUTABLE.to_owned(),
        Vec::new(),
        folder.path().join("compiled"),
        logger.clone(),
    ));
    let (kv, settings) = (
        InMemoryPluginKvStore::default(),
        InMemoryPluginSettingsRepository::default(),
    );
    let store = PluginStore::new(Arc::new(kv), Arc::new(settings));
    let pool = ChildPluginHostPool::new(PluginHostPoolOptions {
        launcher,
        host_entry: "/no/host.js".to_owned(),
        wasm: Some(WasmPlugins {
            program: WasmProgram {
                executable: EXECUTABLE.to_owned(),
                max_megabytes,
            },
            compiler: compiler.clone(),
        }),
        runtime_args: Vec::new(),
        host_read_paths: Vec::new(),
        hello: SandboxHello {
            host_version: "1.2.3".to_owned(),
            sdk_versions: vec!["0.1.0".to_owned()],
            capabilities: vec!["commands".to_owned(), "tasks".to_owned()],
        },
        logger,
        store: Arc::new(store),
        handshake_timeout: Duration::from_secs(60),
        stop_grace: Duration::from_secs(2),
        trusted_worker_plugins: Vec::new(),
        owner: None,
    });
    let events = Recording::default();
    let heard = events.clone();
    pool.on_event(Arc::new(move |event| heard.push(event)));
    Hosts {
        folder,
        compiler,
        pool,
        events,
    }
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
#[tokio::test]
async fn a_plugin_in_an_endless_loop_ends_with_its_link() {
    let hosts = hosts(64);
    let compiled = hosts.compiler.compiled(&plugin(), CompileFor::Use).await;
    let CompiledPlugin { file, key } = compiled.expect("it compiles");
    let plugin = plugin();
    let mut args = plugin_args(&plugin.plugin_id, &plugin.location, &plugin.server_entry);
    args.push("--wasm-memory-megabytes=64".to_owned());
    let mut started = launcher().spawn(&process(args)).expect("it starts");
    let say = |head: &str, method: &str, params: &str| {
        started.process.send(format!(
            r#"{{"jsonrpc":"2.0",{head}"method":"{method}","params":{params}}}"#
        ));
    };
    let file = Json::Text(file).to_text();
    let compiled = format!(r#"{{"file":{file},"key":"{key}"}}"#);
    say("", "$/compiled", &compiled);
    say(
        r#""id":1,"#,
        "lifecycle.hello",
        r#"{"hello":{"hostVersion":"1","sdkVersions":["0.1.0"],"capabilities":[],"context":"host","pluginId":"test"}}"#,
    );
    let hello = started.events.recv().await;
    let Some(LinkEvent::Message(hello, ..)) = hello else {
        panic!("{hello:?}");
    };
    assert!(hello.to_text().contains("sdkVersion"), "{hello:?}");
    say(
        r#""id":2,"#,
        "commands.invoke",
        r#"{"call":{"id":2,"caller":{"userId":"owner","displayName":"Owner"}},"request":{"commandId":"test.hang","selection":[],"layout":"dual","pointer":"fine"}}"#,
    );
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_ends_with_its_link(started).await;
}

async fn assert_ends_with_its_link(mut started: StartedProcess) {
    started.process.close();
    let next = started.events.recv().await;
    assert!(matches!(next, Some(LinkEvent::Disconnected)), "{next:?}");
    let ended = started.events.recv().await;
    assert!(
        matches!(ended, Some(LinkEvent::Exited(ExitStatus::Code(0)))),
        "{ended:?}"
    );
}

/// As the compiler of a server that is killed does, before its work and in the middle of it.
#[tokio::test]
async fn a_compiler_ends_with_its_link() {
    let args = vec![COMPILER_ARGUMENT.to_owned()];
    let started = launcher().spawn(&process(args.clone())).expect("it starts");
    assert_ends_with_its_link(started).await;

    let started = launcher().spawn(&process(args)).expect("it starts");
    let mut stream = started.process.open_stream();
    let request = CompileRequest {
        stream: stream.id().into(),
        background: false,
    };
    started.process.send(request.to_json_text());
    let plugin = plugin();
    let component = std::fs::read(Path::new(&plugin.location).join(&plugin.server_entry));
    // Compiling takes many times this.
    let memory = || resident_bytes(started.process.pid()).unwrap_or(0);
    let before = memory();
    stream
        .write(component.expect("a file").into())
        .await
        .expect("a link");
    stream.end().await.expect("a link");
    while memory() < before + (8 << 20) {
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    // The next event is the end of the link, so there was no answer yet.
    assert_ends_with_its_link(started).await;
}

/// The next activation replaces a damaged file, so the plugin runs.
#[tokio::test]
async fn a_damaged_compiled_plugin_is_made_again() {
    let hosts = hosts(64);
    hosts.pool.prepare(&plugin()).await.expect("it compiles");
    let mut files = std::fs::read_dir(hosts.folder.path().join("compiled")).expect("a folder");
    let file = files.next().expect("a file").expect("a file").path();
    let mut bytes = std::fs::read(&file).expect("a file");
    *bytes.last_mut().expect("bytes") ^= 1;
    std::fs::write(&file, &bytes).expect("a file");
    hosts.pool.activate(&plugin()).await.expect("it starts");
    assert_ne!(std::fs::read(&file).expect("a file"), bytes);
}

#[tokio::test]
async fn a_file_that_is_no_component_is_named() {
    let hosts = hosts(64);
    std::fs::write(hosts.folder.path().join("plugin.wasm"), "text").expect("a file");
    let broken = PluginHostSpec {
        location: hosts.folder.path().display().to_string(),
        ..plugin()
    };
    let refused = hosts.pool.activate(&broken).await.expect_err("it fails");
    let expected = "The server entry failed to load: The file is not a valid WebAssembly component";
    assert!(refused.message.starts_with(expected), "{refused:?}");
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

/// What a plugin with a limit of 64 MB may make its process take: that, as much again in calls that wait and in
/// one that is being read, and the program itself.
const CEILING: u64 = 320 << 20;

/// Runs a command of the plugin; the most memory its process took meanwhile.
async fn measured(hosts: &Hosts, name: &str) -> (Result<PluginAction, DomainError>, u64) {
    hosts.pool.activate(&plugin()).await.expect("it starts");
    let command = hosts.command(name, Duration::from_secs(5));
    tokio::pin!(command);
    let mut most = 0;
    loop {
        tokio::select! {
            answer = &mut command => return (answer, most),
            () = tokio::time::sleep(Duration::from_millis(2)) => {
                most = most.max(hosts.pool.memory_usage("test").await.unwrap_or(0));
            }
        }
    }
}

/// The copies the host has of what the plugin passes are not in the memory of the plugin, whose limit is 64 MB.
#[tokio::test]
async fn calls_that_a_plugin_does_not_wait_for_take_little_memory() {
    for name in ["pile-writes", "pile-reads"] {
        let hosts = hosts(64);
        let (answer, most) = measured(&hosts, name).await;
        assert!(most < CEILING, "{name}: {} MB", most >> 20);
        assert_eq!(reason(answer), "crashed", "{name}");
    }
}

/// They wait in its process, because it never comes to take them. All of them would be over 2 GB.
#[tokio::test]
async fn answers_that_a_plugin_does_not_take_do_not_fill_the_memory() {
    let hosts = hosts(64);
    let (answer, most) = measured(&hosts, "pile-answers").await;
    assert!(most < CEILING, "{} MB", most >> 20);
    assert_eq!(reason(answer), "timeout");
}

#[tokio::test]
async fn a_plan_of_50_000_moves_between_folders_six_deep_passes() {
    let hosts = hosts(512);
    hosts.pool.activate(&plugin()).await.expect("it starts");
    let answer = hosts.command("large-plan", PATIENCE).await;
    let Ok(PluginAction::SubmitPlan(plan)) = answer else {
        panic!("{:?}", answer.map(|_| "another action"));
    };
    assert_eq!(plan.operations.len(), 50_000);
}

#[tokio::test]
async fn a_plan_of_50_000_moves_between_folders_eight_deep_is_refused_as_too_large() {
    let hosts = hosts(512);
    hosts.pool.activate(&plugin()).await.expect("it starts");
    let refused = hosts.command("too-large-plan", PATIENCE).await;
    let error = refused.expect_err("it is too large");
    for part in ["is too large", ": select fewer items"] {
        assert!(error.message.contains(part), "{}", error.message);
    }
    hosts
        .pool
        .activate(&plugin())
        .await
        .expect("it starts again");
    hosts.command("echo", PATIENCE).await.expect("an answer");
}

#[tokio::test]
async fn a_plugin_has_only_so_many_open_streams() {
    let hosts = hosts(64);
    let (answer, most) = measured(&hosts, "pile-streams").await;
    assert!(most < CEILING, "{} MB", most >> 20);
    let Ok(PluginAction::ShowMessage { text, .. }) = answer else {
        panic!("{answer:?}");
    };
    assert_eq!(text.to_string_lossy(), "opened 1024");
}
