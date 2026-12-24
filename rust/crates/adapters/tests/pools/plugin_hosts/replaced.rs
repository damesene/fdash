//! No counterpart: activations of one plugin that overlap, because one waits for a compiler (ADR-0042).

use std::sync::atomic::Ordering;

use fdash_adapters::plugins::PluginHostPoolOptions;
use fdash_application::plugins::PluginRuntime;
use fdash_application::ports::{ExitStatus, PluginHostEvent, PluginHostPool as _, PluginHostSpec};

use super::harness::{Hosts, echo, reason, well_behaved};
use crate::fake_compiler::FakeCompiler;
use crate::fake_process::settle;

fn wasm() -> PluginHostSpec {
    PluginHostSpec {
        runtime: PluginRuntime::Wasm,
        server_entry: "plugin.wasm".to_owned(),
        ..echo()
    }
}

/// Hosts whose compiler is held.
fn held() -> (Hosts, FakeCompiler) {
    let compiler = FakeCompiler::default();
    compiler.hold(true);
    let wasm = Some(compiler.plugins());
    let change = |options| PluginHostPoolOptions { wasm, ..options };
    (Hosts::with_options(well_behaved, change), compiler)
}

fn exits(hosts: &Hosts) -> usize {
    let events = hosts.events.all().into_iter();
    events
        .filter(|event| matches!(event, PluginHostEvent::Exited { .. }))
        .count()
}

#[tokio::test(start_paused = true)]
async fn only_the_last_of_two_activations_that_wait_starts_a_host() {
    let (hosts, compiler) = held();
    let wasm = wasm();
    let (first, second, ()) = tokio::join!(
        hosts.pool.activate(&wasm),
        async {
            settle().await;
            hosts.pool.activate(&wasm).await
        },
        async {
            settle().await;
            settle().await;
            compiler.hold(false);
        }
    );
    assert_eq!(reason(first), "stopped");
    second.expect("it starts");
    assert_eq!(hosts.launcher.specs.all().len(), 1);
    hosts.command("a").await.expect("it runs");
}

#[tokio::test(start_paused = true)]
async fn a_plugin_stopped_while_it_is_compiled_starts_no_host() {
    for all in [false, true] {
        let (hosts, compiler) = held();
        let wasm = wasm();
        let (activated, ()) = tokio::join!(hosts.pool.activate(&wasm), async {
            settle().await;
            if all {
                hosts.pool.stop_all().await;
            } else {
                hosts.pool.release("echo").await;
            }
            compiler.hold(false);
        });
        assert_eq!(reason(activated), "stopped");
        assert_eq!(hosts.launcher.specs.all().len(), 0);
    }
}

#[tokio::test(start_paused = true)]
async fn the_running_host_ends_only_when_its_successor_can_start() {
    let (hosts, compiler) = held();
    compiler.hold(false);
    let wasm = wasm();
    hosts.pool.activate(&wasm).await.expect("it starts");
    compiler.hold(true);
    let (second, ()) = tokio::join!(hosts.pool.activate(&wasm), async {
        settle().await;
        assert_eq!(hosts.host().signals.all(), []);
        compiler.hold(false);
    });
    second.expect("it starts");
    let [old, new] = hosts
        .launcher
        .processes
        .all()
        .try_into()
        .expect("two hosts");
    assert_eq!(old.signals.all().len(), 1);
    assert_eq!(new.signals.all(), []);
}

/// It would count as a crash of the host that runs now.
#[tokio::test(start_paused = true)]
async fn the_late_end_of_a_replaced_host_is_not_told() {
    let hosts = Hosts::new();
    hosts.pool.activate(&echo()).await.expect("it starts");
    let old = hosts.host();
    old.stuck.store(true, Ordering::SeqCst);
    hosts.pool.activate(&echo()).await.expect("it starts");
    settle().await;
    let before = exits(&hosts);
    old.exit(ExitStatus::Code(1));
    settle().await;
    assert_eq!(exits(&hosts), before);
    hosts.command("a").await.expect("the new host runs");
}
