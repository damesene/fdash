//! Counterpart of `packages/job-runtime/src/plugin-task/plugin-task-runner.test.ts` and
//! `task-files.test.ts`, through the messages of a worker.

use std::sync::Arc;

use fdash_application::ports::{
    BytesReader, HttpClient, HttpRequest, HttpResponse, ProcessPermissions, Program,
};
use fdash_application::testing::{FakeClock, InMemoryVfs, Recording, test_path};
use fdash_contracts::Json;
use fdash_domain::DomainError;
use fdash_job_runtime::plugin_sandbox::PluginTools;

use crate::scripted_sandbox::{ACCEPTED, Answer, Plugin, ScriptedSandboxes, call_of, error};
use crate::supervisor::{Supervisor, field, text, type_of, types_of};
use crate::{ROOTS, start_job};

const OUTPUT: &str = r#"{"report":{"columns":[],"rows":[]}}"#;

/// Answers every request with a film.
#[derive(Debug, Clone, Default)]
pub(crate) struct Films(Recording<HttpRequest>);

impl HttpClient for Films {
    fn fetch(&self, request: HttpRequest) -> Result<HttpResponse, DomainError> {
        self.0.push(request);
        Ok(HttpResponse {
            status: 200,
            headers: vec![("content-type".to_owned(), "application/json".to_owned())],
            body: Box::new(BytesReader::new(r#"{"year":1979}"#)),
        })
    }
}

pub(crate) fn media() -> Arc<InMemoryVfs> {
    let media = InMemoryVfs::new(&test_path("/media"), Arc::new(FakeClock::new(1_000)));
    media.seed_file("/a.txt", "hello world");
    Arc::new(media)
}

fn task(capabilities: &str) -> String {
    start_job(&format!(
        r#"{{"id":"j1","kind":"pluginTask","attempt":1,"task":{{"pluginId":"checksum","taskName":"hash","input":{{"n":1}}}},"plugin":{{"id":"checksum","version":"1.0.0","directory":"/plugins/checksum","serverEntry":"dist/server.js"}},"caller":{{"userId":"owner","displayName":"Owner"}},"network":["movies.example","*.cdn.example:8443"],"roots":{ROOTS},"sandbox":{{"entry":"/app/plugin-host.js","runtimeArgs":[],"readPaths":["/app"]}},"hello":{{"hostVersion":"test","sdkVersions":["0.1.0"],"capabilities":{capabilities}}}}}"#
    ))
}

/// A worker whose plugin is `sandboxes`, with its task begun.
fn begin(sandboxes: &ScriptedSandboxes, media: &Arc<InMemoryVfs>, http: &Films) -> Supervisor {
    let tools = PluginTools {
        launcher: Arc::new(sandboxes.clone()),
        http: Arc::new(http.clone()),
    };
    let supervisor = Supervisor::with_plugins(Arc::clone(media), tools);
    supervisor.send(&task(r#"["tasks","kv.user"]"#));
    supervisor
}

/// The last message of a worker with this plugin.
fn result_of(sandboxes: &ScriptedSandboxes) -> Json {
    last(begin(sandboxes, &media(), &Films::default()))
}

fn last(mut supervisor: Supervisor) -> Json {
    supervisor.until("result").pop().unwrap()
}

/// The result of a task whose plugin does this.
fn result_with(
    script: impl Fn(&Plugin, u64) -> Answer + Send + Sync + 'static,
) -> (Json, ScriptedSandboxes) {
    let sandboxes = plugin(script);
    (result_of(&sandboxes), sandboxes)
}

fn plugin(script: impl Fn(&Plugin, u64) -> Answer + Send + Sync + 'static) -> ScriptedSandboxes {
    ScriptedSandboxes::new(ACCEPTED, move |plugin, _, params| {
        script(plugin, call_of(params))
    })
}

fn assert_failed(result: &Json, reason: &str) {
    assert_eq!(text(result, &["status"]), Some("failed"), "{result:?}");
    assert_eq!(text(result, &["error", "code"]), Some("PLUGIN_ERROR"));
    let details = |name| text(result, &["error", "details", name]);
    assert_eq!(
        (details("pluginId"), details("reason")),
        (Some("checksum"), Some(reason))
    );
}

#[test]
fn a_task_runs_in_a_sandbox_without_writes_network_or_children() {
    let sandboxes = ScriptedSandboxes::new(ACCEPTED, |_, method, params| {
        assert_eq!(method, "tasks.run");
        let request = field(params, &["request"]).unwrap().to_text();
        assert_eq!(request, r#"{"taskId":"hash","input":{"n":1}}"#);
        Ok(OUTPUT.to_owned())
    });
    let result = result_of(&sandboxes);
    assert_eq!(
        result.to_text(),
        format!(r#"{{"type":"result","status":"succeeded","pluginOutput":{OUTPUT}}}"#)
    );
    let spec = sandboxes.specs.take().pop().unwrap();
    assert!(spec.same_group);
    let Program::Node {
        entry, permissions, ..
    } = spec.program
    else {
        panic!("not Node");
    };
    assert_eq!(entry, "/app/plugin-host.js");
    let expected = ProcessPermissions {
        fs_read: vec!["/app".to_owned(), "/plugins/checksum".to_owned()],
        ..ProcessPermissions::default()
    };
    assert_eq!(permissions, Some(expected));
    assert!(sandboxes.signals.is_empty());
}

#[test]
fn a_task_reports_progress_asks_and_uses_the_store() {
    let sandboxes = plugin(|plugin, call| {
        let progress =
            |done| format!(r#"{{"call":{call},"update":{{"itemsDone":{done},"itemsTotal":2}}}}"#);
        plugin.notify("job.progress", &progress(1));
        plugin.notify("job.progress", &progress(2));
        let question = format!(
            r#"{{"call":{call},"question":{{"title":"Go?","message":"Really","choices":[{{"id":"yes","label":"Yes"}}]}}}}"#
        );
        let answer = plugin.request("job.ask", &question).unwrap();
        assert_eq!(answer.to_text(), r#"{"choice":"yes"}"#);
        let key = format!(r#"{{"call":{call},"scope":"user","key":"last"}}"#);
        assert_eq!(plugin.request("kv.get", &key).unwrap().to_text(), "null");
        assert_eq!(plugin.request("kv.get", &key), Err("notFound".to_owned()));
        plugin.notify("job.progress", &progress(3));
        Ok("{}".to_owned())
    });
    let mut supervisor = begin(&sandboxes, &media(), &Films::default());
    let done = |message: &Json| {
        let done = field(message, &["progress", "itemsDone"]).unwrap();
        done.to_text()
    };
    // The second is due only later, but comes before the question.
    let asked = supervisor.until("question");
    assert_eq!(types_of(&asked)[1..], ["progress", "progress", "question"]);
    assert_eq!([done(&asked[1]), done(&asked[2])], ["1", "2"]);
    let question = field(&asked[3], &["question"]).unwrap();
    assert_eq!(text(question, &["title"]), Some("Go?"));
    let id = text(question, &["questionId"]).unwrap();
    supervisor.send(&format!(
        r#"{{"type":"choice","questionId":"{id}","choice":"yes"}}"#
    ));
    for answer in ["", r#","error":{"code":"notFound","message":"gone"}"#] {
        let asked = supervisor.until("storeRequest").pop().unwrap();
        let request = field(&asked, &["request"]).unwrap().to_text();
        assert_eq!(
            request,
            r#"{"method":"kv.get","scope":"user","key":"last"}"#
        );
        let id = field(&asked, &["requestId"]).unwrap().to_text();
        supervisor.send(&format!(
            r#"{{"type":"storeResult","requestId":{id}{answer}}}"#
        ));
    }
    let rest = supervisor.until("result");
    assert_eq!(types_of(&rest), ["progress", "result"]);
    assert_eq!(done(&rest[0]), "3");
    assert_eq!(text(&rest[1], &["status"]), Some("succeeded"));
}

#[test]
fn progress_that_was_held_back_comes_while_the_task_runs() {
    let sandboxes = plugin(|plugin, call| {
        for done in 1..=2 {
            let update = format!(r#"{{"call":{call},"update":{{"bytesDone":{done}}}}}"#);
            plugin.notify("job.progress", &update);
        }
        plugin.wait_for_cancel();
        Err(error("cancelled"))
    });
    let mut supervisor = begin(&sandboxes, &media(), &Films::default());
    supervisor.until("progress");
    supervisor.until("progress");
    supervisor.send(r#"{"type":"cancel","reason":"user"}"#);
    let result = last(supervisor);
    assert_eq!(
        result.to_text(),
        r#"{"type":"result","status":"cancelled"}"#
    );
}

#[test]
fn a_task_has_no_outputs() {
    let (result, _) = result_with(|plugin, call| {
        let path = r#"{"rootId":"media","mounts":[],"segments":[]}"#;
        let made = plugin.request(
            "outputs.mkdir",
            &format!(r#"{{"call":{call},"path":{path}}}"#),
        );
        Err(error(&made.unwrap_err()))
    });
    assert_failed(&result, "unsupported");
}

#[test]
fn a_task_reaches_the_hosts_of_its_network_permission() {
    let http = Films::default();
    let sandboxes = plugin(|plugin, call| {
        let fetch = |url| {
            let request = format!(
                r#"{{"call":{call},"request":{{"method":"GET","url":"{url}","headers":[{{"name":"accept","value":"application/json"}}]}}}}"#
            );
            plugin.request("http.fetch", &request)
        };
        let film = fetch("https://movies.example/search?q=Alien").unwrap();
        assert_eq!(field(&film, &["status"]).unwrap().to_text(), "200");
        let headers = field(&film, &["headers"]).unwrap().to_text();
        assert_eq!(
            headers,
            r#"[{"name":"content-type","value":"application/json"}]"#
        );
        let body = plugin.read_stream(field(&film, &["body"]).unwrap());
        assert_eq!(body.as_deref(), Some(r#"{"year":1979}"#));
        for (url, code) in [
            ("http://movies.example:8080/", "permissionDenied"),
            ("https://evil.example/", "permissionDenied"),
            ("movies", "invalidInput"),
        ] {
            assert_eq!(fetch(url), Err(code.to_owned()), "{url}");
        }
        Ok("{}".to_owned())
    });
    let result = last(begin(&sandboxes, &media(), &http));
    assert_eq!(text(&result, &["status"]), Some("succeeded"), "{result:?}");
    let [request] = http.0.take().try_into().unwrap();
    assert_eq!(request.url, "https://movies.example/search?q=Alien");
    assert_eq!(request.timeout.as_secs(), 30);
}

#[test]
fn a_plugin_that_dies_during_the_task_has_crashed() {
    let (result, _) = result_with(|plugin, _| {
        plugin.crash();
        Ok("{}".to_owned())
    });
    assert_failed(&result, "crashed");
}

#[test]
fn a_plugin_that_breaks_the_protocol_is_told_apart_by_how_it_did() {
    let ways = [
        (false, "A message is not a JSON-RPC envelope"),
        (true, "It does not read what it is told"),
    ];
    for (is_deaf, problem) in ways {
        let (result, _) = result_with(move |plugin, _| {
            if is_deaf {
                plugin.stop_reading();
                plugin.notify("log.write", r#"{"level":"info","message":"hi"}"#);
            } else {
                plugin.babble();
            }
            plugin.wait_for_cancel();
            Err(error("ioError"))
        });
        assert_failed(&result, "protocolError");
        let expected = format!("The plugin broke the protocol: {problem}");
        assert_eq!(text(&result, &["error", "message"]), Some(&*expected));
    }
}

#[test]
fn a_plugin_that_its_host_would_refuse_runs_no_task() {
    let refused = |hello: &str| {
        let sandboxes = ScriptedSandboxes::new(hello, |_, _, _| Ok("{}".to_owned()));
        let result = result_of(&sandboxes);
        assert_failed(&result, "handshake");
        // It ends with its link.
        assert!(sandboxes.signals.is_empty());
        text(&result, &["error", "message"]).unwrap().to_owned()
    };
    assert_eq!(
        refused(r#"{"sdkVersion":"0.1.0","requires":["job.ask"],"uses":[]}"#),
        "The plugin cannot run here: Requires capabilities this fdash does not offer: job.ask"
    );
    assert_eq!(
        refused(r#"{"sdkVersion":"0.2.0","requires":["tasks"],"uses":[]}"#),
        "The plugin cannot run here: Built against SDK 0.2.0; this fdash implements 0.1.0"
    );
}

/// The parameters of a `files` import for a path given as its JSON segments.
pub(crate) fn file(call: u64, root: &str, names: &[&str], more: &str) -> String {
    let names = names.iter();
    let segments: Vec<_> = names
        .map(|name| format!(r#"{{"tag":"text","val":"{name}"}}"#))
        .collect();
    let segments = segments.join(",");
    format!(
        r#"{{"call":{call},"path":{{"rootId":"{root}","mounts":[],"segments":[{segments}]}}{more}}}"#
    )
}

#[test]
fn a_task_stats_and_reads_files_of_its_roots() {
    let (result, _) = result_with(|plugin, call| {
        let entry = plugin.request("files.stat", &file(call, "media", &["a.txt"], ""));
        let entry = entry.unwrap();
        assert_eq!(text(&entry, &["name", "val"]), Some("a.txt"));
        assert_eq!(text(&entry, &["kind"]), Some("file"));
        assert_eq!(field(&entry, &["size"]).unwrap().to_text(), "11");
        let top = plugin.request("files.stat", &file(call, "media", &[], ""));
        assert_eq!(text(&top.unwrap(), &["name", "val"]), Some("media"));
        let range = r#","offset":6,"length":5"#;
        let stream = plugin.request("files.read", &file(call, "media", &["a.txt"], range));
        assert_eq!(
            plugin.read_stream(&stream.unwrap()).as_deref(),
            Some("world")
        );
        for (root, name, code) in [
            ("secret", "a.txt", "permissionDenied"),
            ("media", "..", "invalidInput"),
            ("media", "missing", "notFound"),
        ] {
            let path = file(call, root, &[name], "");
            assert_eq!(plugin.request("files.stat", &path), Err(code.to_owned()));
            assert_eq!(plugin.request("files.read", &path), Err(code.to_owned()));
        }
        Ok("{}".to_owned())
    });
    assert_eq!(text(&result, &["status"]), Some("succeeded"), "{result:?}");
}

#[test]
fn a_large_folder_is_read_once_for_all_its_pages() {
    let media = media();
    for index in 0..1_500 {
        media.seed_file(&format!("/many/f{index:05}"), "x");
    }
    let changed = Arc::clone(&media);
    let sandboxes = plugin(move |plugin, call| {
        let page = |cursor: &str| {
            let page = plugin.request("files.listDir", &file(call, "media", &["many"], cursor));
            page.map(|page| {
                let Some(Json::List(entries)) = field(&page, &["entries"]) else {
                    panic!("no entries");
                };
                let cursor = text(&page, &["cursor"]).map(str::to_owned);
                (entries.len(), cursor)
            })
        };
        let next = r#","cursor":"1000""#;
        assert_eq!(page(""), Ok((1_000, Some("1000".to_owned()))));
        changed.seed_file("/many/late", "x");
        assert_eq!(page(next), Ok((500, None)));
        // A listing that was read to its end is not kept.
        assert_eq!(page(next), Ok((501, None)));
        assert_eq!(page(r#","cursor":"x""#), Err("invalidInput".to_owned()));
        Ok("{}".to_owned())
    });
    let result = last(begin(&sandboxes, &media, &Films::default()));
    assert_eq!(type_of(&result), "result");
    assert_eq!(text(&result, &["status"]), Some("succeeded"), "{result:?}");
}
