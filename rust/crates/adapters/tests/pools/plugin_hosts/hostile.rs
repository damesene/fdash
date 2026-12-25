//! A plugin that writes to its descriptor 1, where the link to the core is: it loses its own process and
//! nothing else (ADR-0014, amendment of 2026-12-24).

use std::time::Duration;

use fdash_application::plugins::PluginAction;
use fdash_application::ports::{LogLevel, PluginHostEvent, PluginHostExitReason, PluginHostPool};
use fdash_domain::{DomainError, UserIdentity};

use super::harness::{call, command, listen, reason};
use super::real_host::{fixture, mirror, pool};
use crate::fake_process::run_alone;

async fn attack(
    pool: &(dyn PluginHostPool + 'static),
    id: &str,
) -> Result<PluginAction, DomainError> {
    let limit = Duration::from_secs(30);
    pool.call("hostile", command(id), UserIdentity::owner(), limit)
        .await
}

/// Each attack ends the hostile plugin's process for this problem, and nothing else.
async fn assert_each_ends_its_process_alone(attacks: &[(&str, &str)]) {
    let (pool, _) = pool();
    let events = listen(&pool);
    pool.activate(&mirror()).await.expect("it starts");
    let hostile = fixture("hostile", "hostile-plugin");
    for (id, problem) in attacks {
        let before = events.all().len();
        pool.activate(&hostile).await.expect("it starts again");
        assert_eq!(reason(attack(&pool, id).await), "protocolError", "{id}");
        let heard = events.all().split_off(before);
        let [
            PluginHostEvent::Log {
                plugin_id,
                level: LogLevel::Error,
                message,
                ..
            },
            PluginHostEvent::Exited { plugin_ids, reason },
        ] = heard.as_slice()
        else {
            panic!("{id}: {heard:?}");
        };
        assert_eq!(plugin_id, "hostile");
        assert_eq!(*plugin_ids, ["hostile"]);
        assert_eq!(*reason, PluginHostExitReason::ProtocolError, "{id}");
        let message = message.to_string_lossy();
        assert!(message.contains(problem), "{id}: {message}");
        // The other plugin never notices.
        call(&pool, command("write")).await.expect("an answer");
    }
}

#[tokio::test]
async fn what_a_plugin_writes_into_the_link_ends_its_process_alone() {
    assert_each_ends_its_process_alone(&[
        ("text", "Bytes that are no frame of the link"),
        ("flood", "Bytes that are no frame of the link"),
        ("oldFrame", "Frame 0 where frame 1 was to come"),
        ("tooLong", "Frame of kind 1 with length 4294967295"),
        ("notJson", "not JSON"),
        ("forged", "Frame 1 where frame 2 was to come"),
        ("halfFrame", "not UTF-8"),
    ])
    .await;
}

// Tests of their own, because a link waits before it refuses.
#[tokio::test]
async fn announcing_streams_of_unknown_calls_ends_a_process_alone() {
    assert_each_ends_its_process_alone(&[("announcements", "not handled yet")]).await;
}

#[tokio::test]
async fn announcing_streams_of_a_running_call_ends_a_process_alone() {
    assert_each_ends_its_process_alone(&[("announcementsOfOne", "not handled yet")]).await;
}

#[tokio::test]
async fn a_plugin_that_ends_its_link_but_goes_on_is_ended() {
    let (pool, _) = pool();
    let events = listen(&pool);
    let hostile = fixture("hostile", "hostile-plugin");
    pool.activate(&hostile).await.expect("it starts");
    assert_eq!(reason(attack(&pool, "closeAndGoOn").await), "crashed");
    let heard = events.all();
    let Some(PluginHostEvent::Exited { reason, .. }) = heard.last() else {
        panic!("{heard:?}");
    };
    assert_eq!(*reason, PluginHostExitReason::Crashed);
    pool.activate(&hostile).await.expect("it starts again");
    attack(&pool, "print").await.expect("an answer");
}

/// Work in Node's thread pool (compression, hashes, files) must hold up neither what the plugin says nor what it is
/// told.
#[tokio::test]
async fn a_plugin_whose_thread_pool_is_busy_is_reached_and_answers() {
    let (pool, _) = pool();
    let hostile = fixture("hostile", "hostile-plugin");
    pool.activate(&hostile).await.expect("it starts");
    attack(&pool, "busyPool").await.expect("an answer");
    for _ in 0..3 {
        let answer = attack(&pool, "jobsDone").await.expect("an answer");
        let PluginAction::ShowMessage { text, .. } = answer else {
            panic!("{answer:?}");
        };
        assert_eq!(text.to_string_lossy(), "0 jobs done");
    }
    pool.kill("hostile").await;
}

#[tokio::test]
#[ignore = "what the next test runs to see its stderr, not a test"]
async fn a_plugin_prints() {
    let (pool, _) = pool();
    let hostile = fixture("hostile", "hostile-plugin");
    pool.activate(&hostile).await.expect("it starts");
    for _ in 0..2 {
        attack(&pool, "print").await.expect("the link goes on");
    }
    pool.release("hostile").await;
}

#[test]
fn what_a_plugin_prints_goes_to_the_log_of_the_core() {
    let output = run_alone("plugin_hosts::hostile::a_plugin_prints");
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{errors}");
    for line in ["fdash-test: console.log", "fdash-test: process.stdout"] {
        assert_eq!(errors.matches(line).count(), 2, "{errors}");
    }
}
