//! Start, handshake, crash and stop of plugin hosts.

use std::sync::atomic::Ordering;
use std::time::Duration;

use fdash_application::plugins::PluginRuntime;
use fdash_application::ports::{
    ExitStatus, KillSignal, LogLevel, PluginHelloAnswer, PluginHostEvent, PluginHostExitReason,
    PluginHostPool as _, PluginHostSpec, ProcessPermissions, Program,
};

use super::harness::{Hosts, echo, json, log, object, reason, spec, text, well_behaved};
use crate::fake_process::{advance, seconds, settle};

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
        sdk_version: "0.1.0".to_owned(),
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

/// ADR-0037.
#[tokio::test(start_paused = true)]
async fn a_web_assembly_plugin_starts_in_the_same_host_entry() {
    let hosts = Hosts::new();
    let wasm = PluginHostSpec {
        runtime: PluginRuntime::Wasm,
        server_entry: "plugin.wasm".to_owned(),
        ..echo()
    };
    hosts.pool.activate(&wasm).await.expect("it starts");
    let [spec] = hosts.launcher.specs.all().try_into().expect("one host");
    let last = spec.args.last().expect("arguments");
    assert_eq!(last, "--plugin-entry=plugin.wasm");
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
        ("sdkVersions", r#"["0.1.0"]"#),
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
    };
    let expected = [line("slow disk"), line(&"x".repeat(4_000))];
    assert_eq!(hosts.events().await, expected);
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
