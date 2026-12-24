//! Counterpart of `packages/application/src/plugins/plugin-host-coordinator.test.ts`.

use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use fdash_application::plugins::{PluginAdmin as _, PluginHosts as _};
use fdash_application::ports::{
    DisabledBy, HOST_UNAVAILABLE, OpenMount, PluginGuestCall, PluginHelloAnswer,
    PluginHostExitReason, PluginRegistry as _, Render, TaskSpawner as _,
};
use fdash_application::testing::{
    FakePluginHostPool, default_answer, discovered, test_manifest, timed_out,
};
use fdash_domain::{
    DomainError, DomainErrorCode, EntryName, PluginSource, PluginStatus, RenditionFormat,
    UserIdentity,
};
use futures_util::FutureExt as _;
use futures_util::future::join3;

use super::setup::{Hosts, IDLE_MS, Plugins, ping, reason_of, retry_after, test_mount};

struct Setup {
    plugins: Plugins,
    hosts: Hosts,
}

fn setup() -> Setup {
    let packages = ["echo", "other"].map(|id| discovered(test_manifest(id), PluginSource::Builtin));
    let plugins = Plugins::new(packages);
    let hosts = Hosts::new(plugins.manager.clone(), plugins.logger.clone(), None);
    Setup { plugins, hosts }
}

impl Setup {
    fn status(&self) -> PluginStatus {
        let echo = self.hosts.tasks.run(self.plugins.manager.get("echo"));
        echo.unwrap().plugin.status
    }
}

fn load_failed() -> DomainError {
    DomainError::new(DomainErrorCode::PluginError, "load failed")
}

fn greet(hosts: &Hosts, hello: Result<PluginHelloAnswer, DomainError>) {
    let mut answers = hosts.pool.hello.lock().unwrap();
    answers.insert("echo".to_owned(), hello);
}

/// Every command hangs until its timeout.
fn hang(pool: &FakePluginHostPool) {
    pool.answer_with(|request| match request.call {
        PluginGuestCall::InvokeCommand(_) => Err(timed_out(request)),
        _ => default_answer(request),
    });
}

#[test]
fn activates_a_plugin_on_its_first_call() {
    let Setup { hosts, .. } = setup();
    assert!(!hosts.coordinator.is_active("echo"));
    hosts.run_call().unwrap();
    assert_eq!(hosts.pool.activated.all(), ["echo"]);
    let calls = hosts.pool.calls.all();
    let methods: Vec<_> = calls.iter().map(|request| request.call.method()).collect();
    assert_eq!(methods, ["lifecycle.activate", "commands.invoke"]);
    let PluginGuestCall::Activate(activate) = &calls[0].call else {
        panic!("the first call activates");
    };
    assert_eq!(activate.event, "onCommand:echo.ping");
    assert_eq!(calls[1].caller, UserIdentity::owner());
    assert_eq!(calls[1].timeout, Duration::from_secs(5));
    assert!(hosts.coordinator.is_active("echo"));
}

#[test]
fn prepares_enabled_plugins_and_goes_on_after_a_failure() {
    let Setup { plugins, hosts } = setup();
    *hosts.pool.unprepared.lock().unwrap() = Some("echo".to_owned());
    let ids = ["echo", "unknown", "other"].map(String::from);
    hosts.tasks.run(hosts.coordinator.prepare(&ids));
    assert_eq!(hosts.pool.prepared.all(), ["echo", "other"]);
    assert_eq!(hosts.pool.activated.all(), Vec::<String>::new());
    let records = plugins.logger.records.all();
    let messages: Vec<_> = records.iter().map(|record| &*record.message).collect();
    let message = "A plugin could not be prepared for its first use";
    assert_eq!(messages, [message]);
}

#[test]
fn starts_a_host_once_for_concurrent_first_calls() {
    let Setup { hosts, .. } = setup();
    let calls = join3(hosts.call("echo"), hosts.call("echo"), hosts.call("echo"));
    let (first, second, third) = hosts.tasks.run(calls);
    assert!(first.is_ok() && second.is_ok() && third.is_ok());
    assert_eq!(hosts.pool.activated.all(), ["echo"]);
    // One `activate` and three commands.
    assert_eq!(hosts.pool.calls.len(), 4);
}

/// JavaScript goes on with a call nobody waits for; here its future is dropped.
#[test]
fn goes_on_with_a_call_whose_caller_went_away() {
    let Setup { hosts, .. } = setup();
    hosts.pool.defer_activations.store(true, Ordering::SeqCst);
    assert!(hosts.call("echo").now_or_never().is_none());
    hosts.tasks.settle();
    let accepted = Ok(FakePluginHostPool::accepted());
    hosts.pool.finish_activation(0, accepted);
    hosts.tasks.settle();
    assert!(hosts.coordinator.is_active("echo"));
    assert_eq!(hosts.pool.calls.len(), 2);
}

#[test]
fn fails_a_plugin_whose_handshake_needs_a_missing_capability() {
    let setup = setup();
    let hosts = &setup.hosts;
    let answer = PluginHelloAnswer {
        requires: vec!["vfs.provider".to_owned()],
        ..FakePluginHostPool::accepted()
    };
    greet(hosts, Ok(answer));
    let refused = hosts.run_call();
    assert_eq!(reason_of(&refused).as_deref(), Some("handshake"));
    assert_eq!(setup.status(), PluginStatus::Failed);
    let echo = hosts.tasks.run(setup.plugins.manager.get("echo"));
    let expected = "Requires capabilities this fdash does not offer: vfs.provider";
    assert_eq!(echo.unwrap().plugin.reason.as_deref(), Some(expected));
    assert_eq!(hosts.pool.released.all(), ["echo"]);
    assert!(!hosts.pool.is_running("echo"));
}

#[test]
fn refuses_calls_to_a_plugin_that_is_not_enabled() {
    let Setup { plugins, hosts } = setup();
    hosts.tasks.run(plugins.manager.disable("echo")).unwrap();
    let refused = hosts.run_call().unwrap_err();
    assert_eq!(refused.code, DomainErrorCode::PluginError);
    assert!(hosts.pool.activated.is_empty());
}

#[test]
fn stops_idle_hosts_and_starts_them_again_on_the_next_call() {
    let Setup { hosts, .. } = setup();
    hosts.run_call().unwrap();
    hosts.tasks.run(hosts.call("other")).unwrap();
    hosts.clock.advance(IDLE_MS - 1);
    hosts.tasks.run(hosts.call("other")).unwrap();
    hosts.clock.advance(1);
    hosts.tasks.run(hosts.coordinator.sweep_idle());
    assert_eq!(hosts.pool.released.all(), ["echo"]);
    assert!(hosts.coordinator.is_active("other"));
    hosts.run_call().unwrap();
    assert_eq!(hosts.pool.activated.all(), ["echo", "other", "echo"]);
}

#[test]
fn restarts_a_crashed_host_only_after_the_backoff() {
    let Setup { hosts, .. } = setup();
    hosts.run_call().unwrap();
    hosts.pool.crash("echo", PluginHostExitReason::Crashed);
    let waiting = hosts.run_call();
    assert_eq!(reason_of(&waiting).as_deref(), Some("restarting"));
    assert_eq!(retry_after(&waiting), Some(1_000.0));
    // The system sets its clock back by an hour: the plugin waits no longer for it.
    hosts.clock.set(-3_600_000);
    hosts.clock.advance(1_000);
    hosts.run_call().unwrap();
    assert_eq!(hosts.pool.activated.all(), ["echo", "echo"]);
}

#[test]
fn disables_a_plugin_after_three_failures_within_ten_minutes() {
    let setup = setup();
    let Setup { plugins, hosts } = &setup;
    for wait in [1_000, 5_000] {
        hosts.run_call().unwrap();
        hosts.pool.crash("echo", PluginHostExitReason::Crashed);
        hosts.clock.advance(wait);
    }
    hosts.run_call().unwrap();
    let invalid = PluginHostExitReason::ProtocolError;
    hosts.pool.crash("echo", invalid);
    hosts.tasks.settle();
    assert_eq!(setup.status(), PluginStatus::AutoDisabled);
    let echo = hosts.tasks.run(plugins.manager.get("echo")).unwrap();
    let expected = "Disabled after 3 failures within 10 minutes (last: sent an invalid message)";
    assert_eq!(echo.plugin.reason.as_deref(), Some(expected));
    let record = &plugins.state.records()[0];
    assert_eq!(record.disabled_by, Some(DisabledBy::Crashes));
    assert_eq!(record.crash_count, 3);
    hosts.run_call().unwrap_err();
    hosts.tasks.run(plugins.manager.enable("echo")).unwrap();
    hosts.run_call().unwrap();
}

#[test]
fn kills_a_host_whose_call_hung_and_counts_a_failure() {
    let Setup { hosts, .. } = setup();
    hang(&hosts.pool);
    assert_eq!(reason_of(&hosts.run_call()).as_deref(), Some("timeout"));
    assert_eq!(hosts.pool.killed.all(), ["echo"]);
    assert!(!hosts.coordinator.is_active("echo"));
    let waiting = hosts.run_call();
    assert_eq!(reason_of(&waiting).as_deref(), Some("restarting"));
}

#[test]
fn counts_concurrent_timeouts_on_one_hung_host_as_one_failure() {
    let setup = setup();
    let hosts = &setup.hosts;
    hang(&hosts.pool);
    let calls = join3(hosts.call("echo"), hosts.call("echo"), hosts.call("echo"));
    let (first, second, third) = hosts.tasks.run(calls);
    for result in [first, second, third] {
        assert_eq!(reason_of(&result).as_deref(), Some("timeout"));
    }
    assert_eq!(hosts.pool.killed.all(), ["echo"]);
    assert_eq!(setup.status(), PluginStatus::Enabled);
    assert_eq!(retry_after(&hosts.run_call()), Some(1_000.0));
}

type Outcome = Arc<Mutex<Option<Result<(), DomainError>>>>;

/// A call that goes on by itself; its result comes into the returned place.
fn start_call(hosts: &Hosts) -> Outcome {
    let outcome = Outcome::default();
    let place = Arc::clone(&outcome);
    let coordinator = hosts.coordinator.clone();
    let call = async move {
        let owner = UserIdentity::owner();
        let answer = coordinator.call_export("echo", ping().into(), &owner).await;
        *place.lock().unwrap() = Some(answer.map(drop));
    };
    hosts.tasks.spawn(call.boxed());
    hosts.tasks.settle();
    outcome
}

fn ended(outcome: &Outcome) -> Result<(), DomainError> {
    outcome.lock().unwrap().clone().unwrap()
}

#[test]
fn leaves_a_later_activation_alone_when_an_earlier_one_fails() {
    let Setup { hosts, .. } = setup();
    hosts.pool.defer_activations.store(true, Ordering::SeqCst);
    let first = start_call(&hosts);
    hosts.tasks.run(hosts.coordinator.stop("echo"));
    let second = start_call(&hosts);
    hosts.pool.finish_activation(0, Err(load_failed()));
    hosts.tasks.settle();
    ended(&first).unwrap_err();
    let accepted = Ok(FakePluginHostPool::accepted());
    hosts.pool.finish_activation(1, accepted);
    hosts.tasks.settle();
    ended(&second).unwrap();
    assert!(hosts.coordinator.is_active("echo"));
    // No failure was counted, and the running host is still the coordinator's to stop when idle.
    hosts.run_call().unwrap();
    hosts.clock.advance(IDLE_MS);
    hosts.tasks.run(hosts.coordinator.sweep_idle());
    assert!(!hosts.pool.is_running("echo"));
}

#[test]
fn releases_the_host_of_an_activation_stopped_while_it_started() {
    let Setup { hosts, .. } = setup();
    hosts.pool.defer_activations.store(true, Ordering::SeqCst);
    let first = start_call(&hosts);
    hosts.tasks.run(hosts.coordinator.stop("echo"));
    let accepted = Ok(FakePluginHostPool::accepted());
    hosts.pool.finish_activation(0, accepted);
    hosts.tasks.settle();
    assert_eq!(reason_of(&ended(&first)).as_deref(), Some("stopped"));
    assert!(!hosts.pool.is_running("echo"));
    assert!(!hosts.coordinator.is_active("echo"));
    hosts.pool.defer_activations.store(false, Ordering::SeqCst);
    hosts.run_call().unwrap();
}

#[test]
fn recycles_a_host_without_counting_a_failure() {
    let setup = setup();
    let hosts = &setup.hosts;
    hosts.tasks.run(hosts.coordinator.recycle("echo"));
    assert!(hosts.pool.killed.is_empty());
    hosts.run_call().unwrap();
    hosts.tasks.run(hosts.coordinator.recycle("echo"));
    assert_eq!(hosts.pool.killed.all(), ["echo"]);
    assert!(!hosts.coordinator.is_active("echo"));
    hosts.run_call().unwrap();
    assert_eq!(hosts.pool.activated.all(), ["echo", "echo"]);
    assert_eq!(setup.status(), PluginStatus::Enabled);
}

#[test]
fn gives_a_render_and_an_opening_their_own_longer_timeouts() {
    let Setup { hosts, .. } = setup();
    let source_name = EntryName::parse("a.png").unwrap();
    let render = Render {
        rendition_id: "r".to_owned(),
        source: test_mount(),
        source_name: source_name.clone(),
        source_size: 1,
        max_edge: 128,
        formats: vec![RenditionFormat::Webp],
    };
    let open = OpenMount {
        mount: test_mount(),
        provider_id: "zip".to_owned(),
        source_name,
        source_size: 1,
    };
    let owner = UserIdentity::owner();
    let mut timeouts = Vec::new();
    for call in [render.into(), open.into()] {
        // The fake has no picture; only the request matters.
        let answer = hosts.coordinator.call_export("echo", call, &owner);
        drop(hosts.tasks.run(answer));
        let request = hosts.pool.calls.all().pop().unwrap();
        timeouts.push((request.call.method(), request.timeout.as_secs()));
    }
    let expected = [("renditions.render", 15), ("vfs.open", 30)];
    assert_eq!(timeouts, expected);
}

#[test]
fn does_not_count_a_host_it_stopped_itself_as_a_crash() {
    let Setup { hosts, .. } = setup();
    hosts.run_call().unwrap();
    hosts.tasks.run(hosts.coordinator.stop("echo"));
    assert_eq!(hosts.pool.released.all(), ["echo"]);
    hosts.run_call().unwrap();
}

#[test]
fn counts_a_failed_activation_once_and_backs_off() {
    let Setup { hosts, .. } = setup();
    greet(&hosts, Err(load_failed()));
    hosts.run_call().unwrap_err();
    assert_eq!(retry_after(&hosts.run_call()), Some(1_000.0));
}

/// A full disk is not the plugin's fault.
#[test]
fn an_activation_the_machine_prevents_is_no_failure() {
    let Setup { hosts, .. } = setup();
    let unavailable = DomainError::new(DomainErrorCode::IoError, "No space left")
        .with_details([("reason", HOST_UNAVAILABLE.into())]);
    greet(&hosts, Err(unavailable.clone()));
    for _ in 0..5 {
        assert_eq!(hosts.run_call().unwrap_err(), unavailable);
    }
    greet(&hosts, Ok(FakePluginHostPool::accepted()));
    hosts.run_call().unwrap();
}

#[test]
fn an_activation_that_was_stopped_is_no_failure() {
    let Setup { hosts, .. } = setup();
    let stopped = DomainError::new(DomainErrorCode::PluginError, "The plugin was stopped")
        .with_details([("reason", "stopped".into())]);
    greet(&hosts, Err(stopped.clone()));
    for _ in 0..5 {
        assert_eq!(hosts.run_call().unwrap_err(), stopped);
    }
    greet(&hosts, Ok(FakePluginHostPool::accepted()));
    hosts.pool.answer_with({
        let stopped = stopped.clone();
        move |_| Err(stopped.clone())
    });
    for _ in 0..5 {
        assert_eq!(hosts.run_call().unwrap_err(), stopped);
    }
}

#[test]
fn kills_a_host_whose_plugin_does_not_activate() {
    let Setup { hosts, .. } = setup();
    hosts.pool.answer_with(|_| Err(load_failed()));
    hosts.run_call().unwrap_err();
    assert_eq!(hosts.pool.killed.all(), ["echo"]);
    assert!(!hosts.coordinator.is_active("echo"));
}

#[test]
fn stops_every_host_at_shutdown() {
    let Setup { hosts, .. } = setup();
    hosts.run_call().unwrap();
    hosts.tasks.run(hosts.call("other")).unwrap();
    hosts.tasks.run(hosts.coordinator.stop_all());
    assert!(!hosts.pool.is_running("echo") && !hosts.pool.is_running("other"));
    assert!(!hosts.coordinator.is_active("echo"));
}
