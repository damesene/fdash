//! Plugin code in jobs: tasks with their stored data, plugins of a plan, and downloads.

use std::sync::Arc;

use async_trait::async_trait;
use fdash_adapters::process::{SandboxHello, WorkerPluginOptions};
use fdash_application::plugins::{
    PluginRuntime, PluginStoreAccess, PluginStoreCaller, PluginStoreRequest, StoreScope,
};
use fdash_application::ports::{
    DownloadLaunch, ExitStatus, PlanPlugin, PlanPluginsLaunch, PluginHostSpec, PluginTaskLaunch,
    StepOutput, WorkerEvent, WorkerExitReason, WorkerPool as _, WorkerResult, WorkerStartRequest,
};
use fdash_application::testing::{Recording, test_path};
use fdash_domain::{
    DomainError, DomainErrorCode, DownloadRun, EntryName, Job, JobLabel, JobTask, Operation,
    ProviderId, UserIdentity, create_download_job, create_plugin_task_job,
};
use fdash_json::Json;

use super::harness::{Setup, new_job, request};
use crate::fake_compiler::{FakeCompiler, KEY};
use crate::fake_process::{assert_event, settle};

#[derive(Debug, Default, Clone)]
struct Store(Recording<(PluginStoreCaller, PluginStoreRequest)>);

#[async_trait]
impl PluginStoreAccess for Store {
    async fn handle(
        &self,
        caller: &PluginStoreCaller,
        request: PluginStoreRequest,
    ) -> Result<Option<Json>, DomainError> {
        let fails = matches!(request, PluginStoreRequest::KvDelete { .. });
        self.0.push((caller.clone(), request));
        if fails {
            return Err(DomainError::new(DomainErrorCode::NotFound, "gone"));
        }
        Ok(Some("value".into()))
    }
}

fn setup() -> (Setup, Store) {
    with_compiler(&FakeCompiler::default())
}

fn with_compiler(compiler: &FakeCompiler) -> (Setup, Store) {
    let store = Store::default();
    let setup = Setup::with_plugins(WorkerPluginOptions {
        sandbox_entry: "/app/host.js".to_owned(),
        wasm: Some(compiler.plugins()),
        runtime_args: vec!["--flag".to_owned()],
        read_paths: vec!["/app".to_owned()],
        hello: SandboxHello {
            host_version: "0.9.0".to_owned(),
            api_versions: vec!["0.1.0".to_owned()],
            capabilities: vec!["tasks".to_owned()],
        },
        store: Arc::new(store.clone()),
    });
    (setup, store)
}

const SANDBOX: [&str; 3] = [
    r#""sandbox":{"entry":"/app/host.js","runtimeArgs":["--flag"],"readPaths":["/app"],"wasm":{"executable":"/app/fdash","maxMegabytes":64}}"#,
    r#""hello":{"hostVersion":"0.9.0","apiVersions":["0.1.0"],"capabilities":["tasks"]}"#,
    r#""caller":{"userId":"owner","displayName":"Owner"}"#,
];

fn plugin() -> PluginHostSpec {
    PluginHostSpec {
        plugin_id: "acme".to_owned(),
        version: "1.0.0".to_owned(),
        location: "/plugins/acme".to_owned(),
        server_entry: "server.js".to_owned(),
        runtime: PluginRuntime::Js,
    }
}

fn plugins(output: StepOutput) -> PlanPluginsLaunch {
    PlanPluginsLaunch {
        plugins: vec![PlanPlugin {
            plugin: plugin(),
            providers: vec![ProviderId::parse("acme.zip").expect("an id")],
            operation_outputs: vec![("pack".to_owned(), output)],
        }],
        caller: UserIdentity::owner(),
    }
}

fn task_job() -> Job {
    let task = JobTask {
        plugin_id: "acme".to_owned(),
        task_name: "scan".to_owned(),
        input: Json::parse(r#"{"deep":true}"#).expect("JSON"),
        plugin_version: "1.0.0".to_owned(),
        is_quiet: false,
        device: None,
    };
    let label = JobLabel::Plugin {
        plugin_id: "acme".to_owned(),
        command_id: None,
        title: "Scan".into(),
        items: None,
    };
    create_plugin_task_job(new_job("job-1"), task, label)
}

fn task() -> WorkerStartRequest {
    let roots = ["media", "gone"].map(|id| test_path(&format!("/{id}")).root_id().clone());
    WorkerStartRequest {
        plugin_task: Some(PluginTaskLaunch {
            plugin: plugin(),
            readable_roots: roots.to_vec(),
            network: vec!["example.com".to_owned()],
            caller: UserIdentity::owner(),
        }),
        ..request(&task_job())
    }
}

fn download() -> WorkerStartRequest {
    let run = DownloadRun {
        plugin_id: "acme".to_owned(),
        operation_id: "pack".to_owned(),
        sources: vec![test_path("/media/a.txt")],
        file_name: EntryName::parse("a.zip").expect("a name"),
        mime: "application/zip".to_owned(),
    };
    let job = create_download_job(new_job("job-1"), &run).expect("a job");
    let plugins = plugins(StepOutput::Download);
    WorkerStartRequest {
        download: Some(DownloadLaunch { run, plugins }),
        ..request(&job)
    }
}

fn assert_parts<'a>(text: &str, parts: impl IntoIterator<Item = &'a str>) {
    for part in parts {
        assert!(text.contains(part), "{part} in {text}");
    }
}

#[tokio::test(start_paused = true)]
async fn a_task_gets_its_readable_roots_and_its_sandbox() {
    let (setup, _) = setup();
    let worker = setup.start_request(task());
    worker.process.ready();
    settle().await;
    let [start] = worker.process.messages().try_into().expect("one message");
    let own = [
        r#""kind":"pluginTask""#,
        r#""task":{"pluginId":"acme","taskName":"scan","input":{"deep":true}}"#,
        r#""plugin":{"id":"acme","version":"1.0.0","directory":"/plugins/acme","serverEntry":"server.js"}"#,
        r#""roots":[{"id":"media","capabilities":{"writable":false"#,
        r#""writableRoots":["media"]"#,
        r#""network":["example.com"]"#,
    ];
    assert_parts(&start, own.into_iter().chain(SANDBOX));
}

/// The three kinds of jobs with a WebAssembly plugin.
fn with_wasm(setup: &Setup) -> [WorkerStartRequest; 3] {
    let wasm = || PluginHostSpec {
        server_entry: "server.wasm".to_owned(),
        runtime: PluginRuntime::Wasm,
        ..plugin()
    };
    let (mut task, mut download) = (task(), download());
    task.plugin_task.as_mut().expect("a task").plugin = wasm();
    let packed = download.download.as_mut().expect("a download");
    let mut launch = plugins(StepOutput::File);
    for launch in [&mut packed.plugins, &mut launch] {
        launch.plugins.first_mut().expect("a plugin").plugin = wasm();
    }
    let plan = WorkerStartRequest {
        plan_plugins: Some(launch),
        ..request(&setup.job)
    };
    [task, download, plan]
}

/// ADR-0042.
#[tokio::test(start_paused = true)]
async fn a_job_waits_until_its_web_assembly_plugins_are_compiled() {
    let compiler = FakeCompiler::default();
    let (setup, _) = with_compiler(&compiler);
    for (index, request) in with_wasm(&setup).into_iter().enumerate() {
        compiler.hold(true);
        let mut started = setup.pool.start(request).expect("it starts");
        settle().await;
        assert_eq!(setup.launcher.processes.all().len(), index);
        assert_event!(
            started.events.try_recv().ok(),
            WorkerEvent::Progress(progress) if progress.waiting
        );
        compiler.hold(false);
        settle().await;
        let process = setup.launcher.processes.all().pop().expect("a worker");
        process.ready();
        settle().await;
        let [start] = process.messages().try_into().expect("one message");
        let named = format!(r#""compiled":{{"file":"/cache/acme.cwasm","key":"{KEY}"}}"#);
        assert_parts(&start, [&*named]);
        process.exit(ExitStatus::Code(0));
        settle().await;
    }
}

#[tokio::test(start_paused = true)]
async fn a_job_whose_plugin_does_not_compile_fails_without_a_worker() {
    let (setup, _) = with_compiler(&FakeCompiler::failing());
    for request in with_wasm(&setup) {
        let mut started = setup.pool.start(request).expect("it starts");
        settle().await;
        let events: Vec<_> = std::iter::from_fn(|| started.events.try_recv().ok()).collect();
        let [.., result, exited] = &*events else {
            panic!("{events:?}");
        };
        assert_event!(
            Some(result),
            WorkerEvent::Result(WorkerResult::Failed { error: Some(error), .. })
                if error.message == "It does not compile"
        );
        assert_event!(Some(exited), WorkerEvent::Exited { .. });
    }
    assert!(setup.launcher.processes.all().is_empty());
}

#[tokio::test(start_paused = true)]
async fn a_job_is_cancelled_while_its_plugin_is_compiled() {
    let compiler = FakeCompiler::default();
    compiler.hold(true);
    let (setup, _) = with_compiler(&compiler);
    let [task, ..] = with_wasm(&setup);
    let mut started = setup.pool.start(task).expect("it starts");
    settle().await;
    started.handle.cancel("no longer needed");
    settle().await;
    let events: Vec<_> = std::iter::from_fn(|| started.events.try_recv().ok()).collect();
    assert!(
        matches!(
            &*events,
            [
                ..,
                WorkerEvent::Result(WorkerResult::Cancelled { .. }),
                WorkerEvent::Exited { .. }
            ]
        ),
        "{events:?}"
    );
    compiler.hold(false);
    settle().await;
    assert!(setup.launcher.processes.all().is_empty());
}

#[tokio::test(start_paused = true)]
async fn the_stored_data_of_a_task_is_served_for_the_owner_of_the_job() {
    let (setup, store) = setup();
    let worker = setup.start_request(task());
    worker.process.say(
        r#"{"type":"storeRequest","requestId":1,"request":{"method":"kv.get","scope":"user","key":"k"}}"#,
    );
    worker.process.say(
        r#"{"type":"storeRequest","requestId":2,"request":{"method":"kv.delete","scope":"global","key":"k"}}"#,
    );
    settle().await;
    let expected = [
        r#"{"type":"storeResult","requestId":1,"result":"value"}"#,
        r#"{"type":"storeResult","requestId":2,"error":{"code":"notFound","message":"gone"}}"#,
    ];
    assert_eq!(worker.process.messages(), expected);
    let (caller, first) = store.0.all().remove(0);
    assert_eq!(caller.plugin_id.as_str(), "acme");
    assert_eq!(caller.user_id.as_str(), "owner");
    let expected = PluginStoreRequest::KvGet {
        scope: StoreScope::User,
        key: "k".into(),
    };
    assert_eq!(first, expected);
}

#[tokio::test(start_paused = true)]
async fn the_output_of_a_task_is_read_as_the_plugins() {
    let result = |path: &str| {
        format!(
            r#"{{"type":"result","status":"succeeded","pluginOutput":{{"plan":{{"title":"Go","conflictPolicy":"ask","operations":[{{"tag":"mkdir","val":{{"path":{{"rootId":"media","mounts":[],"segments":[{{"tag":"text","val":"{path}"}}]}}}}}}]}}}}}}"#
        )
    };
    let (setup, _) = setup();
    let mut worker = setup.start_request(task());
    worker.process.say(&result("new"));
    let expected = [Operation::Mkdir {
        path: test_path("/media/new"),
    }];
    assert_event!(
        worker.events().await.last(),
        WorkerEvent::Result(WorkerResult::Succeeded { plugin_output: Some(output), .. })
            if output.plan.as_ref().is_some_and(|plan| plan.operations == expected)
    );
    worker.process.say(&result(".."));
    assert_event!(
        worker.events().await.last(),
        WorkerEvent::Result(WorkerResult::Failed { error: Some(error), .. })
            if error.code == DomainErrorCode::PluginError
    );
}

#[tokio::test(start_paused = true)]
async fn a_plan_gets_the_plugins_it_needs() {
    let (setup, _) = setup();
    let worker = setup.start_request(WorkerStartRequest {
        plan_plugins: Some(plugins(StepOutput::File)),
        ..request(&setup.job)
    });
    worker.process.ready();
    settle().await;
    let [start] = worker.process.messages().try_into().expect("one message");
    let own = [
        r#""kind":"plan""#,
        r#""serverEntry":"server.js","operationOutputs":{"pack":"file"},"providers":["acme.zip"]"#,
        r#""capabilities":{"writable":true"#,
    ];
    assert_parts(&start, own.into_iter().chain(SANDBOX));
}

#[tokio::test(start_paused = true)]
async fn the_file_of_a_download_is_handed_on_whichever_comes_first() {
    for announced_first in [true, false] {
        let (setup, _) = setup();
        let mut worker = setup.start_request(download());
        worker.process.ready();
        settle().await;
        let [start] = worker.process.messages().try_into().expect("one message");
        let own = [
            r#""kind":"download""#,
            r#""inputs":[{"rootId":"media","segments":["a.txt"]}]"#,
            r#""fileName":"a.zip""#,
            r#""operationOutputs":{"pack":"download"}"#,
            r#""capabilities":{"writable":false"#,
        ];
        assert_parts(&start, own.into_iter().chain(SANDBOX));

        let announce = r#"{"type":"download","stream":1}"#;
        if announced_first {
            worker.process.say(announce);
            settle().await;
        }
        let mut file = worker.process.open_stream();
        settle().await;
        if !announced_first {
            assert!(worker.events().await.is_empty());
            worker.process.say(announce);
        }
        file.write("PK".into()).await.expect("the link is open");
        file.end().await.expect("the link is open");
        let events = worker.events().await;
        assert_eq!(events.len(), 1);
        let Some(WorkerEvent::Download(mut stream)) = events.into_iter().next() else {
            panic!("no file");
        };
        assert_eq!(stream.next().await, Some(Ok("PK".into())));
        assert_eq!(stream.next().await, None);

        worker.process.say(announce);
        assert_event!(
            worker.events().await.last(),
            WorkerEvent::Exited {
                reason: WorkerExitReason::ProtocolError,
                ..
            }
        );
    }
}

#[tokio::test(start_paused = true)]
async fn a_download_without_a_file_just_ends() {
    let (setup, _) = setup();
    let mut worker = setup.start_request(download());
    worker.process.exit(ExitStatus::Code(1));
    let events = worker.events().await;
    assert_eq!(events.len(), 1);
    assert_event!(
        events.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::Crashed,
            ..
        }
    );
}

#[tokio::test(start_paused = true)]
async fn plugin_code_is_refused_where_no_sandbox_is_set_up() {
    let setup = Setup::new();
    for request in [task(), download()] {
        let error = setup.pool.start(request).expect_err("nothing to run it");
        assert_eq!(error.code, DomainErrorCode::Unsupported);
    }
    assert!(setup.launcher.specs.is_empty());
}
