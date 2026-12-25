//! Start, handshake, crash and stop of plugin hosts.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use fdash_adapters::plugins::{CompileFor, PluginHostPoolOptions};
use fdash_application::plugins::PluginRuntime;
use fdash_application::ports::{
    ExitStatus, KillSignal, LogLevel, PluginHelloAnswer, PluginHostEvent, PluginHostExitReason,
    PluginHostPool as _, PluginHostSpec, ProcessPermissions, Program,
};
use fdash_application::testing::Recording;
use fdash_json::{Json, JsonObject};

use super::harness::{Hosts, echo, json, log, object, reason, spec, text, well_behaved};
use crate::fake_compiler::FakeCompiler;
use crate::fake_process::{FakeProcess, advance, seconds, settle};

fn exited(plugin_id: &str, reason: PluginHostExitReason) -> PluginHostEvent {
    PluginHostEvent::Exited {
        plugin_ids: vec![plugin_id.to_owned()],
        reason,
    }
}

#[tokio::test(start_paused = true)]
async fn a_host_starts_under_the_permission_model_and_its_answer_is_passed_on() {
    let hosts = Hosts::new();
    let expected = PluginHelloAnswer {
        api_version: "0.1.0".to_owned(),
        requires: Vec::new(),
        uses: Vec::new(),
    };
    assert_eq!(hosts.pool.activate(&echo()).await, Ok(expected));
    let [spec] = hosts.launcher.specs.all().try_into().expect("one host");
    let expected = [
        "--fdash-plugin=echo",
        "--plugin-dir=/app/plugins/echo",
        "--plugin-entry=dist/server.js",
    ];
    assert_eq!(spec.args, expected);
    let expected = Program::Node {
        entry: "/app/apps/plugin-host/dist/main.js".to_owned(),
        runtime_args: Vec::new(),
        permissions: Some(ProcessPermissions {
            fs_read: vec!["/app".to_owned(), "/app/plugins/echo".to_owned()],
            ..ProcessPermissions::default()
        }),
    };
    assert_eq!(spec.program, expected);
}

/// ADR-0042.
#[tokio::test(start_paused = true)]
async fn a_web_assembly_plugin_starts_in_the_executable_of_this_core() {
    let heard = Recording::default();
    let methods = heard.clone();
    let (hosts, compiler) = with_compiler(FakeCompiler::default(), move |host, message| {
        methods.push(text(message, "method"));
        well_behaved(host, message);
    });
    let wasm = wasm();
    hosts.pool.activate(&wasm).await.expect("it starts");
    hosts.pool.activate(&echo()).await.expect("it starts");
    let [first, second] = hosts.launcher.specs.all().try_into().expect("two hosts");
    assert_eq!(first.program, Program::Executable("/app/fdash".to_owned()));
    let expected = [
        "--fdash-plugin=echo",
        "--plugin-dir=/app/plugins/echo",
        "--plugin-entry=plugin.wasm",
        "--wasm-memory-megabytes=64",
    ];
    assert_eq!(first.args, expected);
    assert_eq!(first.env, []);
    assert!(matches!(second.program, Program::Node { .. }));
    let expected = ("echo".to_owned(), CompileFor::Use);
    assert_eq!(compiler.asked.all(), [expected]);
    let hello = "lifecycle.hello";
    assert_eq!(heard.all(), ["$/compiled", hello, hello]);
}

fn wasm() -> PluginHostSpec {
    PluginHostSpec {
        runtime: PluginRuntime::Wasm,
        server_entry: "plugin.wasm".to_owned(),
        ..echo()
    }
}

fn with_compiler(
    compiler: FakeCompiler,
    plugin: impl Fn(&Arc<FakeProcess>, &JsonObject) + Send + Sync + 'static,
) -> (Hosts, FakeCompiler) {
    let wasm = Some(compiler.plugins());
    let change = |options| PluginHostPoolOptions { wasm, ..options };
    (Hosts::with_options(plugin, change), compiler)
}

#[tokio::test(start_paused = true)]
async fn a_web_assembly_plugin_that_does_not_compile_starts_no_host() {
    let (hosts, _) = with_compiler(FakeCompiler::failing(), well_behaved);
    assert_eq!(reason(hosts.pool.activate(&wasm()).await), "loadFailed");
    assert_eq!(hosts.launcher.specs.all().len(), 0);
}

#[tokio::test(start_paused = true)]
async fn preparing_a_plugin_compiles_it_and_starts_nothing() {
    let (hosts, compiler) = with_compiler(FakeCompiler::default(), well_behaved);
    hosts.pool.prepare(&wasm()).await.expect("it compiles");
    hosts
        .pool
        .prepare(&echo())
        .await
        .expect("there is nothing to do");
    let expected = ("echo".to_owned(), CompileFor::Later);
    assert_eq!(compiler.asked.all(), [expected]);
    assert_eq!(hosts.launcher.specs.all().len(), 0);
}

/// ADR-0042: Node runs none.
#[tokio::test(start_paused = true)]
async fn a_web_assembly_plugin_is_refused_where_nothing_runs_it() {
    let hosts = Hosts::new();
    assert_eq!(reason(hosts.pool.activate(&wasm()).await), "loadFailed");
    assert_eq!(hosts.launcher.specs.all().len(), 0);
}

#[tokio::test(start_paused = true)]
async fn the_hello_names_the_context_and_the_plugin() {
    let hosts = Hosts::with(|host, message| {
        if text(message, "method") == "lifecycle.hello" {
            log(host, &json(object(message, "params"), "hello"));
        }
        well_behaved(host, message);
    });
    hosts.pool.activate(&echo()).await.expect("it starts");
    let events = hosts.events().await;
    let [PluginHostEvent::Log { message, .. }] = &*events else {
        panic!("{events:?}");
    };
    let hello = fdash_json::Json::parse(&message.to_string_lossy()).expect("JSON");
    let fdash_json::Json::Object(hello) = hello else {
        panic!("{hello:?}");
    };
    for (field, expected) in [
        ("hostVersion", r#""1.2.3""#),
        ("apiVersions", r#"["0.1.0"]"#),
        ("capabilities", r#"["commands"]"#),
        ("context", r#""host""#),
        ("pluginId", r#""echo""#),
    ] {
        assert_eq!(json(&hello, field), expected, "{field}");
    }
}

#[tokio::test(start_paused = true)]
async fn a_second_start_ends_the_first_host() {
    let hosts = Hosts::new();
    hosts.pool.activate(&echo()).await.expect("it starts");
    let first = hosts.host();
    hosts.pool.activate(&echo()).await.expect("it starts again");
    assert_eq!(first.signals.all(), [KillSignal::Kill]);
    hosts.command("echo.hi").await.expect("the second answers");
}

#[tokio::test(start_paused = true)]
async fn a_message_that_is_not_the_protocol_kills_the_host() {
    let hosts = Hosts::with(|host, _| host.say(r#"{"type":"helloReply"}"#));
    let answer = hosts.pool.activate(&echo()).await;
    assert_eq!(reason(answer), "protocolError");
    assert_eq!(hosts.host().signals.all().first(), Some(&KillSignal::Kill));
}

#[tokio::test(start_paused = true)]
async fn a_message_that_is_not_the_protocol_is_told_once() {
    let hosts = Hosts::new();
    hosts.pool.activate(&echo()).await.expect("it starts");
    hosts.host().say(r#"{"type":"helloReply"}"#);
    hosts.host().say(r#"{"type":"helloReply"}"#);
    let expected = [exited("echo", PluginHostExitReason::ProtocolError)];
    assert_eq!(hosts.events().await, expected);
    let signals = hosts.host().signals.all();
    assert_eq!(signals.first(), Some(&KillSignal::Kill));
}

/// Its answers would fill the memory of the core.
#[tokio::test(start_paused = true)]
async fn a_host_that_does_not_read_what_it_is_told_is_ended() {
    let hosts = Hosts::new();
    hosts.pool.activate(&echo()).await.expect("it starts");
    let host = hosts.host();
    let request = r#"{"jsonrpc":"2.0","id":1,"method":"nothing.here","params":{}}"#;
    host.unread_bytes.store(256 << 20, Ordering::SeqCst);
    host.say(request);
    assert_eq!(hosts.events().await, []);
    host.unread_bytes.store((256 << 20) + 1, Ordering::SeqCst);
    host.say(request);
    host.say(request);
    let message =
        "The plugin process broke its link, so it was ended: It does not read what it is told";
    let said = PluginHostEvent::Log {
        plugin_id: "echo".to_owned(),
        level: LogLevel::Error,
        message: message.into(),
        fields: JsonObject::default(),
    };
    let expected = [said, exited("echo", PluginHostExitReason::ProtocolError)];
    assert_eq!(hosts.events().await, expected);
}

/// It asks much at once, then it neither reads nor sends anything.
#[tokio::test(start_paused = true)]
async fn a_silent_host_that_does_not_read_its_answers_is_ended() {
    let hosts = Hosts::with(|host, message| {
        if text(message, "method") != "commands.invoke" {
            return well_behaved(host, message);
        }
        let call = json(object(object(message, "params"), "call"), "id");
        for id in 9001..9004 {
            let params = format!(r#"{{"call":{call},"scope":"user","key":"late"}}"#);
            host.say(&format!(
                r#"{{"jsonrpc":"2.0","id":{id},"method":"kv.get","params":{params}}}"#
            ));
        }
        host.unread_per_message.store(100 << 20, Ordering::SeqCst);
    });
    hosts.pool.activate(&echo()).await.expect("it starts");
    let checks = async {
        settle().await;
        assert_eq!(hosts.store.0.all().len(), 3);
        assert_eq!(hosts.events().await, []);
        advance(seconds(1)).await;
        let heard = hosts.events().await;
        let end = exited("echo", PluginHostExitReason::ProtocolError);
        assert_eq!(heard.last(), Some(&end), "{heard:?}");
    };
    let (answer, ()) = tokio::join!(hosts.command("any"), checks);
    assert_eq!(reason(answer), "protocolError");
}

#[tokio::test(start_paused = true)]
async fn a_request_counts_until_it_is_answered_and_an_announced_stream_until_it_is_dropped() {
    let memory = Arc::<AtomicUsize>::default();
    let counted = Arc::clone(&memory);
    let hosts = Hosts::with(move |host, message| {
        if text(message, "method") != "commands.invoke" {
            return well_behaved(host, message);
        }
        let call = json(object(object(message, "params"), "call"), "id");
        for (id, key) in [(9001, "last"), (9002, "stuck")] {
            let params = format!(r#"{{"call":{call},"scope":"user","key":"{key}"}}"#);
            let request =
                format!(r#"{{"jsonrpc":"2.0","id":{id},"method":"kv.get","params":{params}}}"#);
            host.say_counted(&request, &counted);
        }
        let params = format!(r#"{{"call":{call},"stream":1}}"#);
        let announced = format!(r#"{{"jsonrpc":"2.0","method":"$/stream","params":{params}}}"#);
        host.say_counted(&announced, &counted);
    });
    hosts.pool.activate(&echo()).await.expect("it starts");
    let command = hosts.command("any");
    let checks = async {
        settle().await;
        assert_eq!(memory.load(Ordering::SeqCst), 2);
        drop(hosts.host().open_stream());
        settle().await;
        assert_eq!(memory.load(Ordering::SeqCst), 2);
    };
    let (answer, ()) = tokio::join!(command, checks);
    assert_eq!(reason(answer), "timeout");
    settle().await;
    assert_eq!(memory.load(Ordering::SeqCst), 1);
}

#[tokio::test(start_paused = true)]
async fn a_host_that_does_not_answer_the_handshake_is_killed() {
    let hosts = Hosts::with(|_, _| {});
    assert_eq!(reason(hosts.pool.activate(&echo()).await), "timeout");
    let logged = hosts.logger.records.all().pop().expect("a record");
    assert_eq!(text(&logged.fields, "reason"), "timeout");
    assert_eq!(hosts.host().signals.all(), [KillSignal::Kill]);
    assert_eq!(reason(hosts.command("echo.hi").await), "stopped");
}

#[tokio::test(start_paused = true)]
async fn a_plugin_that_cannot_be_loaded_says_why() {
    let hosts = Hosts::with(|host, _| {
        host.say(concat!(
            r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"SyntaxError","#,
            r#""data":{"code":"pluginError","message":"SyntaxError"}}}"#
        ));
    });
    let failed = hosts.pool.activate(&echo()).await;
    let error = failed.clone().expect_err("it does not start");
    assert!(error.message.contains("SyntaxError"), "{}", error.message);
    assert_eq!(reason(failed), "loadFailed");
}

#[tokio::test(start_paused = true)]
async fn a_crash_fails_the_running_call_and_is_told_once() {
    let hosts = Hosts::new();
    hosts.pool.activate(&echo()).await.expect("it starts");
    let (called, ()) = tokio::join!(hosts.command("silent"), async {
        settle().await;
        hosts.host().exit(ExitStatus::Code(3));
    });
    assert_eq!(reason(called), "crashed");
    let expected = [exited("echo", PluginHostExitReason::Crashed)];
    assert_eq!(hosts.events().await, expected);
    assert_eq!(reason(hosts.command("echo.hi").await), "stopped");
    assert_eq!(hosts.pool.memory_usage("echo").await, None);
}

#[tokio::test(start_paused = true)]
async fn a_host_that_goes_on_without_its_link_is_killed_after_a_moment() {
    let hosts = Hosts::new();
    hosts.pool.activate(&echo()).await.expect("it starts");
    let host = hosts.host();
    host.close_link();
    settle().await;
    advance(Duration::from_millis(1_999)).await;
    assert_eq!(host.signals.len(), 0);
    advance(Duration::from_millis(1)).await;
    assert_eq!(host.signals.all(), [KillSignal::Kill]);
    let events = hosts.events().await;
    let [
        PluginHostEvent::Log {
            level: LogLevel::Error,
            ..
        },
        ended,
    ] = events.as_slice()
    else {
        panic!("{events:?}");
    };
    assert_eq!(*ended, exited("echo", PluginHostExitReason::Crashed));
}

#[tokio::test(start_paused = true)]
async fn a_host_that_was_asked_to_stop_is_ended_by_the_rules_of_the_stop() {
    let hosts = Hosts::new();
    hosts.pool.activate(&echo()).await.expect("it starts");
    let host = hosts.host();
    host.obedient.store(false, Ordering::SeqCst);
    let released = async {
        settle().await;
        advance(seconds(2)).await;
        assert_eq!(host.signals.all(), [KillSignal::Term]);
    };
    tokio::join!(hosts.pool.release("echo"), released);
    let expected = [exited("echo", PluginHostExitReason::Stopped)];
    assert_eq!(hosts.events().await, expected);
}

#[tokio::test(start_paused = true)]
async fn log_lines_are_events_and_long_ones_are_cut() {
    let hosts = Hosts::new();
    hosts.pool.activate(&echo()).await.expect("it starts");
    log(&hosts.host(), "slow disk");
    log(&hosts.host(), &"x".repeat(5_000));
    let line = |message: &str| PluginHostEvent::Log {
        plugin_id: "echo".to_owned(),
        level: LogLevel::Info,
        message: message.into(),
        fields: JsonObject::default(),
    };
    let expected = [line("slow disk"), line(&"x".repeat(4_000))];
    assert_eq!(hosts.events().await, expected);
}

/// Below a name of their own, so none stands where fdash writes `pluginId`.
#[tokio::test(start_paused = true)]
async fn the_fields_of_a_log_line_stand_together_up_to_64_kib() {
    let hosts = Hosts::new();
    hosts.pool.activate(&echo()).await.expect("it starts");
    let log_with = |fields: &str| {
        hosts.host().say(&format!(
            r#"{{"jsonrpc":"2.0","method":"log.write","params":{{"level":"info","message":"hi","fields":{fields}}}}}"#
        ));
    };
    let largest = format!(r#""{}""#, "x".repeat(64 * 1024 - 2));
    let too_large = format!(r#""{}""#, "x".repeat(64 * 1024 - 1));
    let sent = [
        r#"{"pluginId":"other","count":3}"#,
        "[1]",
        &largest,
        &too_large,
    ];
    for fields in sent {
        log_with(fields);
    }
    let heard: Vec<String> = hosts
        .events()
        .await
        .into_iter()
        .map(|event| match event {
            PluginHostEvent::Log { fields, .. } => Json::Object(fields).to_text(),
            PluginHostEvent::Exited { .. } => panic!("{event:?}"),
        })
        .collect();
    let expected = [
        r#"{"fields":{"pluginId":"other","count":3}}"#.to_owned(),
        r#"{"fields":[1]}"#.to_owned(),
        format!(r#"{{"fields":{largest}}}"#),
        r#"{"fieldsTooLarge":65537}"#.to_owned(),
    ];
    assert_eq!(heard, expected);
}

#[tokio::test(start_paused = true)]
async fn a_host_that_is_still_there_after_the_kill_holds_up_nobody() {
    let hosts = Hosts::new();
    for stops_all in [true, false] {
        hosts.pool.activate(&echo()).await.expect("it starts");
        let host = hosts.host();
        host.obedient.store(false, Ordering::SeqCst);
        host.stuck.store(true, Ordering::SeqCst);
        // The paused clock moves on by itself while everything waits.
        if stops_all {
            hosts.pool.stop_all().await;
        } else {
            hosts.pool.kill("echo").await;
        }
        assert_eq!(host.signals.all().last(), Some(&KillSignal::Kill));
    }
    let records = hosts.logger.records.all();
    let given_up = records
        .iter()
        .filter(|it| it.message.contains("does not end"));
    assert_eq!(given_up.count(), 2);
}

#[tokio::test(start_paused = true)]
async fn a_host_that_does_not_end_is_stopped_with_signals() {
    let hosts = Hosts::new();
    hosts.pool.activate(&echo()).await.expect("it starts");
    let good = hosts.host();
    let stuck = spec("stuck", "/app/plugins/stuck");
    hosts.pool.activate(&stuck).await.expect("it starts");
    let stuck = hosts.host();
    stuck.obedient.store(false, Ordering::SeqCst);
    let watching = async {
        settle().await;
        assert_eq!(stuck.signals.len(), 0);
        advance(seconds(2)).await;
        assert_eq!(stuck.signals.all(), [KillSignal::Term]);
        advance(seconds(2)).await;
    };
    tokio::join!(hosts.pool.stop_all(), watching);
    assert_eq!(good.signals.len(), 0);
    assert_eq!(stuck.signals.all(), [KillSignal::Term, KillSignal::Kill]);
    let expected = [
        exited("echo", PluginHostExitReason::Stopped),
        exited("stuck", PluginHostExitReason::Stopped),
    ];
    assert_eq!(hosts.events().await, expected);
}
