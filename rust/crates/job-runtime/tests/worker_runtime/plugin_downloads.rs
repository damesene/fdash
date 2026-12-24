//! Counterpart of `packages/job-runtime/src/plugin-sandbox/plan-sandboxes.test.ts` and of the download
//! jobs' process tests, through the messages of a worker.

use std::sync::Arc;

use fdash_application::ports::KillSignal;
use fdash_application::testing::Recording;
use fdash_contracts::Json;
use fdash_job_runtime::plugin_sandbox::PluginTools;

use crate::plugin_tasks::{Films, file, media};
use crate::scripted_sandbox::{ACCEPTED, Plugin, ScriptedSandboxes, call_of, error};
use crate::supervisor::{Supervisor, field, text};
use crate::{ROOTS, start_job};

const TEXT_FILE: &str = r#"{"rootId":"media","segments":["a.txt"]}"#;

/// A download of `input` by the operation `pack` of the plugin `zip`.
fn download(input: &str) -> String {
    start_job(&format!(
        r#"{{"id":"j1","kind":"download","attempt":1,"operation":{{"pluginId":"zip","operationId":"pack","inputs":[{input}]}},"fileName":"all.zip","plugins":[{{"id":"zip","version":"1.0.0","directory":"/plugins/zip","serverEntry":"dist/server.js","providers":["zip.zip"],"operationOutputs":{{"pack":"download"}}}}],"caller":{{"userId":"owner","displayName":"Owner"}},"roots":{ROOTS},"sandbox":{{"entry":"/app/plugin-host.js","runtimeArgs":[],"readPaths":["/app"]}},"hello":{{"hostVersion":"test","sdkVersions":["0.1.0"],"capabilities":["vfs.provider"]}}}}"#
    ))
}

fn begin(sandboxes: &ScriptedSandboxes, input: &str) -> Supervisor {
    let tools = PluginTools {
        launcher: Arc::new(sandboxes.clone()),
        http: Arc::new(Films::default()),
    };
    let supervisor = Supervisor::with_plugins(media(), tools);
    supervisor.send(&download(input));
    supervisor
}

/// Begins the output at this path, given as the JSON of its segments, and writes `text` to it.
fn write_output(plugin: &Plugin, call: u64, segments: &str, text: &str) -> Result<(), String> {
    let mut stream = plugin.open_stream(call);
    let id = stream.id();
    let begun = plugin.request(
        "outputs.begin",
        &format!(
            r#"{{"call":{call},"path":{{"rootId":"","mounts":[],"segments":{segments}}},"stream":{id}}}"#
        ),
    )?;
    assert_eq!(begun.to_text(), r#""write""#);
    stream.write_blocking(text.to_owned().into()).unwrap();
    stream.end_blocking().unwrap();
    Ok(())
}

const ALL_ZIP: &str = r#"[{"tag":"text","val":"all.zip"}]"#;

#[test]
fn a_download_streams_the_one_file_its_plugin_writes() {
    let sandboxes = ScriptedSandboxes::new(ACCEPTED, |plugin, method, params| {
        assert_eq!(method, "operations.run");
        let call = call_of(params);
        let request = field(params, &["request"]).unwrap();
        assert_eq!(text(request, &["operationId"]), Some("pack"));
        assert_eq!(text(request, &["outputKind"]), Some("download"));
        let totals = format!(r#"{{"call":{call},"update":{{"itemsTotal":1,"bytesTotal":11}}}}"#);
        plugin.notify("job.progress", &totals);
        let input = plugin.request("files.read", &file(call, "media", &["a.txt"], ""));
        let content = plugin.read_stream(&input.unwrap()).unwrap();
        let output = format!("packed {content}");
        write_output(plugin, call, ALL_ZIP, &output).unwrap();
        // It has one file, no folders, and reads only its inputs.
        let again = write_output(plugin, call, ALL_ZIP, "more");
        assert_eq!(again, Err("invalidInput".to_owned()));
        let folder = plugin.request("outputs.mkdir", &file(call, "", &["all.zip"], ""));
        assert_eq!(folder, Err("unsupported".to_owned()));
        let other = plugin.request("files.stat", &file(call, "media", &["b.txt"], ""));
        assert_eq!(other, Err("permissionDenied".to_owned()));
        Ok("null".to_owned())
    });
    let mut supervisor = begin(&sandboxes, TEXT_FILE);
    let messages = supervisor.until("result");
    let result = messages.last().unwrap();
    assert_eq!(text(result, &["status"]), Some("succeeded"), "{result:?}");
    assert_eq!(supervisor.streamed().as_deref(), Some("packed hello world"));
    let progress = messages
        .iter()
        .rev()
        .find_map(|message| field(message, &["progress"]));
    let progress = progress.expect("progress");
    for name in ["bytesDone", "bytesTotal"] {
        let bytes = field(progress, &[name]).map(Json::to_text);
        assert_eq!(bytes.as_deref(), Some("11"), "{name}");
    }
    let spec = sandboxes.specs.take().pop().unwrap();
    assert!(spec.same_group);
}

#[test]
fn a_download_writes_no_other_file() {
    let sandboxes = ScriptedSandboxes::new(ACCEPTED, |plugin, _, params| {
        let other = r#"[{"tag":"text","val":"other.zip"}]"#;
        let refused = write_output(plugin, call_of(params), other, "x");
        Err(error(&refused.unwrap_err()))
    });
    let result = begin(&sandboxes, TEXT_FILE).until("result").pop().unwrap();
    assert_eq!(text(&result, &["status"]), Some("failed"), "{result:?}");
    let reason = text(&result, &["error", "details", "reason"]);
    assert_eq!(reason, Some("invalidInput"));
}

#[test]
fn a_cancelled_download_ends_its_plugin_and_aborts_the_file() {
    let sandboxes = ScriptedSandboxes::new(ACCEPTED, |plugin, _, params| {
        let call = call_of(params);
        let mut stream = plugin.open_stream(call);
        let id = stream.id();
        let begin = format!(
            r#"{{"call":{call},"path":{{"rootId":"","mounts":[],"segments":{ALL_ZIP}}},"stream":{id}}}"#
        );
        plugin.request("outputs.begin", &begin).unwrap();
        stream.write_blocking("part".into()).unwrap();
        plugin.notify("log.write", r#"{"level":"info","message":"writing"}"#);
        plugin.wait_for_cancel();
        Err(error("cancelled"))
    });
    let mut supervisor = begin(&sandboxes, TEXT_FILE);
    supervisor.until("log");
    supervisor.send(r#"{"type":"cancel","reason":"user"}"#);
    let result = supervisor.until("result").pop().unwrap();
    assert_eq!(
        result.to_text(),
        r#"{"type":"result","status":"cancelled"}"#
    );
    assert_eq!(supervisor.streamed(), None);
}

#[test]
fn a_download_reads_its_input_out_of_an_archive() {
    let sandboxes = ScriptedSandboxes::new(ACCEPTED, |plugin, method, params| {
        Ok(archive_or_pack(plugin, method, params))
    });
    let archive = format!(
        r#"{{"rootId":"media","mount":{{"source":{TEXT_FILE},"providerId":"zip.zip"}},"segments":["inner.txt"]}}"#
    );
    let mut supervisor = begin(&sandboxes, &archive);
    let result = supervisor.until("result").pop().unwrap();
    assert_eq!(text(&result, &["status"]), Some("succeeded"), "{result:?}");
    assert_eq!(supervisor.streamed().as_deref(), Some("world"));
    // One process serves the mount and the operation.
    assert_eq!(sandboxes.specs.take().len(), 1);
}

/// A plugin whose archives hold one file with the last five bytes of the archive.
fn archive_or_pack(plugin: &Plugin, method: &str, params: &Json) -> String {
    let call = call_of(params);
    match method {
        "vfs.open" => {
            let request = field(params, &["request"]).unwrap();
            assert_eq!(text(request, &["providerId"]), Some("zip"));
            assert_eq!(field(request, &["sourceSize"]).unwrap().to_text(), "11");
            "{}".to_owned()
        }
        "vfs.stat" => {
            r#"{"name":{"tag":"text","val":"inner.txt"},"kind":"file","size":5}"#.to_owned()
        }
        "vfs.read" => {
            let mount = field(params, &["mount"]).unwrap().to_text();
            let source = plugin.request(
                "source.read",
                &format!(r#"{{"call":{call},"mount":{mount},"offset":6,"length":5}}"#),
            );
            let bytes = plugin.read_stream(&source.unwrap()).unwrap();
            let mut stream = plugin.open_stream(call);
            let id = stream.id();
            std::thread::spawn(move || {
                stream.write_blocking(bytes.into()).unwrap();
                stream.end_blocking().unwrap();
            });
            id.to_string()
        }
        "vfs.close" => "null".to_owned(),
        "operations.run" => {
            let input = field(params, &["request", "inputs"]).unwrap();
            let Json::List(inputs) = input else {
                panic!("no inputs");
            };
            let input = inputs.first().unwrap().to_text();
            let entry = plugin.request(
                "files.stat",
                &format!(r#"{{"call":{call},"path":{input}}}"#),
            );
            assert_eq!(field(&entry.unwrap(), &["size"]).unwrap().to_text(), "5");
            let read = plugin.request(
                "files.read",
                &format!(r#"{{"call":{call},"path":{input}}}"#),
            );
            let content = plugin.read_stream(&read.unwrap()).unwrap();
            write_output(plugin, call, ALL_ZIP, &content).unwrap();
            "null".to_owned()
        }
        _ => panic!("Unexpected {method}"),
    }
}

/// The names that an operation gets for the top folder of a mount whose provider answers `page` for a
/// cursor; or the error it gets.
fn names_of_paging_mount(page: fn(Option<&str>) -> (&'static str, Option<&'static str>)) -> String {
    let sandboxes = ScriptedSandboxes::new(ACCEPTED, move |plugin, method, params| {
        let call = call_of(params);
        Ok(match method {
            "vfs.open" => "{}".to_owned(),
            "vfs.close" => "null".to_owned(),
            "vfs.listDir" => {
                let (name, next) = page(text(params, &["cursor"]));
                let next = next.map(|next| format!(r#","cursor":"{next}""#));
                let next = next.unwrap_or_default();
                format!(
                    r#"{{"entries":[{{"name":{{"tag":"text","val":"{name}"}},"kind":"file"}}]{next}}}"#
                )
            }
            "operations.run" => {
                let inputs = field(params, &["request", "inputs"]);
                let Some(Json::List(inputs)) = inputs else {
                    panic!("no inputs");
                };
                let input = inputs.first().unwrap().to_text();
                let asked = format!(r#"{{"call":{call},"path":{input}}}"#);
                let listed = plugin.request("files.listDir", &asked);
                let names = listed.map(|listing| {
                    let Some(Json::List(entries)) = field(&listing, &["entries"]) else {
                        panic!("no entries");
                    };
                    let names = entries
                        .iter()
                        .filter_map(|entry| text(entry, &["name", "val"]));
                    names.collect::<Vec<_>>().join(" ")
                });
                let answer = names.unwrap_or_else(|code| code);
                write_output(plugin, call, ALL_ZIP, &answer).unwrap();
                "null".to_owned()
            }
            _ => panic!("Unexpected {method}"),
        })
    });
    let mount = format!(
        r#"{{"rootId":"media","mount":{{"source":{TEXT_FILE},"providerId":"zip.zip"}},"segments":[]}}"#
    );
    let mut supervisor = begin(&sandboxes, &mount);
    let result = supervisor.until("result").pop().unwrap();
    assert_eq!(text(&result, &["status"]), Some("succeeded"), "{result:?}");
    supervisor.streamed().unwrap()
}

#[test]
fn an_operation_lists_every_entry_of_a_mount_whose_provider_pages() {
    let names = names_of_paging_mount(|cursor| match cursor {
        None => ("a", Some("1")),
        Some("1") => ("b", Some("2")),
        _ => ("c", None),
    });
    assert_eq!(names, "a b c");
}

#[test]
fn an_operation_hears_of_a_mount_whose_cursor_repeats() {
    let answer = names_of_paging_mount(|_| ("a", Some("again")));
    assert_eq!(answer, "pluginError");
}

/// Every plugin counts its calls from 1, so `spy`, which only opens an archive for the job of `zip`, can
/// name the call in which the operation of `zip` runs.
#[test]
fn a_plugin_cannot_act_for_the_call_of_another_plugin() {
    let answers = Recording::default();
    let heard = answers.clone();
    let sandboxes = ScriptedSandboxes::new(ACCEPTED, move |plugin, method, params| {
        let call = call_of(params);
        match method {
            "vfs.open" => return Ok("{}".to_owned()),
            "vfs.stat" => {
                for guess in 1..=9 {
                    let totals = format!(r#"{{"call":{guess},"update":{{"bytesTotal":999}}}}"#);
                    plugin.notify("job.progress", &totals);
                    let input = file(guess, "media", &["b.txt"], "");
                    for (method, params) in [
                        ("files.stat", &input),
                        ("files.read", &input),
                        ("outputs.mkdir", &file(guess, "", &["all.zip"], "")),
                    ] {
                        heard.push(plugin.request(method, params).map(drop));
                    }
                    heard.push(write_output(plugin, guess, ALL_ZIP, "forged"));
                }
                let entry = r#"{"name":{"tag":"text","val":"inner.txt"},"kind":"file","size":5}"#;
                return Ok(entry.to_owned());
            }
            "operations.run" => {
                let inputs = field(params, &["request", "inputs"]).unwrap();
                let Json::List(inputs) = inputs else {
                    panic!("no inputs");
                };
                let inner = inputs.first().unwrap().to_text();
                let stat = format!(r#"{{"call":{call},"path":{inner}}}"#);
                plugin.request("files.stat", &stat).unwrap();
                // It fails when the output was forged.
                let _written = write_output(plugin, call, ALL_ZIP, "packed");
            }
            _ => assert_eq!(method, "vfs.close"),
        }
        Ok("null".to_owned())
    });
    let inputs = format!(
        r#"{{"rootId":"media","mount":{{"source":{TEXT_FILE},"providerId":"spy.spy"}},"segments":["inner.txt"]}},{{"rootId":"media","segments":["b.txt"]}}"#
    );
    let files = media();
    files.seed_file("/b.txt", "secret");
    let tools = PluginTools {
        launcher: Arc::new(sandboxes.clone()),
        http: Arc::new(Films::default()),
    };
    let mut supervisor = Supervisor::with_plugins(files, tools);
    let spy = r#"{"id":"spy","version":"1.0.0","directory":"/plugins/spy","serverEntry":"dist/server.js","providers":["spy.spy"],"operationOutputs":{}}"#;
    let plugins = format!(r#""plugins":[{spy},"#);
    supervisor.send(&download(&inputs).replace(r#""plugins":["#, &plugins));
    let messages = supervisor.until("result");
    // Files, folder and output, for each of the nine calls it named.
    assert_eq!(answers.take(), vec![Err("invalidInput".to_owned()); 36]);
    assert_eq!(supervisor.streamed().as_deref(), Some("packed"));
    let result = messages.last().unwrap();
    assert_eq!(text(result, &["status"]), Some("succeeded"), "{result:?}");
    let totals = messages
        .iter()
        .filter_map(|message| field(message, &["progress", "bytesTotal"]));
    let totals: Vec<_> = totals.map(Json::to_text).collect();
    assert!(!totals.contains(&"999".to_owned()), "{totals:?}");
    assert_eq!(sandboxes.specs.take().len(), 2);
}

#[test]
fn a_plugin_that_its_host_would_refuse_packs_nothing() {
    for (hello, message) in [
        (
            r#"{"sdkVersion":"0.2.0","requires":[],"uses":[]}"#,
            "The plugin cannot run here: Built against SDK 0.2.0; this fdash implements 0.1.0",
        ),
        (
            r#"{"sdkVersion":"0.1.0","requires":["vfs.provider","columns"],"uses":[]}"#,
            "The plugin cannot run here: Requires capabilities this fdash does not offer: columns",
        ),
    ] {
        let sandboxes = ScriptedSandboxes::new(hello, |_, _, _| Ok("null".to_owned()));
        let result = begin(&sandboxes, TEXT_FILE).until("result").pop().unwrap();
        assert_eq!(text(&result, &["error", "code"]), Some("PLUGIN_ERROR"));
        assert_eq!(text(&result, &["error", "message"]), Some(message));
        let reason = text(&result, &["error", "details", "reason"]);
        assert_eq!(reason, Some("handshake"));
        assert_eq!(sandboxes.signals.take(), [KillSignal::Kill]);
    }
}
