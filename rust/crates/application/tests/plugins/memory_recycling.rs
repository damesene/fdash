//! Counterpart of "memory recycling" in `packages/application/src/plugins/plugin-host-coordinator.test.ts`
//! (ADR-0034 follow-up d).

use fdash_application::plugins::PluginHosts as _;
use fdash_application::ports::LogLevel;
use fdash_application::testing::{LogRecord, RecordingLogger, discovered, test_manifest};
use fdash_domain::PluginSource;
use fdash_json::Json;

use super::setup::{Hosts, Plugins};

const MB: u64 = 1 << 20;

fn setup(limit: Option<u64>, reading: Option<u64>) -> (Plugins, Hosts) {
    let plugins = Plugins::new([discovered(test_manifest("echo"), PluginSource::Builtin)]);
    let hosts = Hosts::new(plugins.manager.clone(), plugins.logger.clone(), limit);
    set_reading(&hosts, reading);
    (plugins, hosts)
}

fn set_reading(hosts: &Hosts, reading: Option<u64>) {
    let reading = reading.map(|bytes| ("echo".to_owned(), bytes));
    hosts.pool.memory.lock().unwrap().extend(reading);
}

fn logged(logger: &RecordingLogger, level: LogLevel) -> Vec<LogRecord> {
    let mut records = logger.records.all();
    records.retain(|record| record.level == level);
    records
}

#[test]
fn starts_a_host_above_the_limit_afresh_after_its_call() {
    let (plugins, hosts) = setup(Some(600 * MB), Some(700 * MB));
    hosts.run_call().unwrap();
    assert_eq!(hosts.pool.released.all(), ["echo"]);
    assert!(!hosts.coordinator.is_active("echo"));
    let warnings = logged(&plugins.logger, LogLevel::Warn);
    assert_eq!(warnings.len(), 1);
    let message = "Plugin host above its memory limit; starting it afresh";
    assert_eq!(warnings[0].message, message);
    let fields = r#"{"pluginId":"echo","residentMegabytes":700,"limitMegabytes":600}"#;
    assert_eq!(Json::Object(warnings[0].fields.clone()).to_text(), fields);
    // The next call starts a fresh host at once: no backoff.
    hosts.run_call().unwrap();
    assert_eq!(hosts.pool.activated.all(), ["echo", "echo"]);
}

#[test]
fn keeps_a_host_below_the_limit_without_a_reading_or_without_a_limit() {
    let cases = [
        (Some(600 * MB), Some(500 * MB)),
        (Some(600 * MB), None),
        (None, Some(900 * MB)),
    ];
    for (limit, reading) in cases {
        let (_, hosts) = setup(limit, reading);
        hosts.run_call().unwrap();
        assert!(hosts.pool.released.is_empty());
        assert!(hosts.coordinator.is_active("echo"));
    }
}

#[test]
fn waits_until_nothing_uses_the_host_any_more() {
    let (_, hosts) = setup(Some(600 * MB), None);
    hosts.run_call().unwrap();
    let lease = hosts.coordinator.lease("echo");
    set_reading(&hosts, Some(700 * MB));
    hosts.run_call().unwrap();
    assert!(hosts.pool.released.is_empty());
    assert!(hosts.coordinator.is_active("echo"));
    drop(lease);
    hosts.tasks.settle();
    assert_eq!(hosts.pool.released.all(), ["echo"]);
}

#[test]
fn reports_a_host_that_keeps_exceeding_once_per_streak() {
    let (plugins, hosts) = setup(Some(600 * MB), Some(700 * MB));
    for _ in 0..5 {
        hosts.run_call().unwrap();
        hosts.clock.advance(1_000);
    }
    assert_eq!(hosts.pool.released.len(), 5);
    let errors = logged(&plugins.logger, LogLevel::Error);
    assert_eq!(errors.len(), 1);
    let message = "Plugin host keeps exceeding its memory limit";
    assert_eq!(errors[0].message, message);
    let fields = r#"{"pluginId":"echo","recycles":3,"limitMegabytes":600}"#;
    assert_eq!(Json::Object(errors[0].fields.clone()).to_text(), fields);
    hosts.run_call().unwrap();
    assert_eq!(logged(&plugins.logger, LogLevel::Error).len(), 2);
}
