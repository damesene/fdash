//! Which plugins may start worker threads (ADR-0034), and the digest that decides it.

use std::fs;
use std::path::Path;

use fdash_adapters::plugins::{TrustedWorkerPlugin, plugin_package_digest};
use fdash_application::ports::{PluginHostPool as _, Program};
use fdash_application::testing::LogRecord;

use super::harness::{Hosts, json, log, object, spec, text, well_behaved};

fn write(folder: &Path, file: &str, content: &str) {
    let path = folder.join(file);
    fs::create_dir_all(path.parent().expect("a folder")).expect("a folder");
    fs::write(path, content).expect("a file");
}

fn package(code: &str) -> tempfile::TempDir {
    let folder = tempfile::tempdir().expect("a folder");
    write(folder.path(), "manifest.json", "{}");
    write(folder.path(), "dist/server.js", code);
    write(folder.path(), "dist/vendor/codec.wasm", "wasm");
    folder
}

fn digest(folder: &Path) -> String {
    plugin_package_digest(folder).expect("a digest")
}

#[test]
fn the_digest_changes_with_the_manifest_and_the_code_only() {
    let folder = package("export {};");
    let folder = folder.path();
    let mut before = digest(folder);
    // What `pluginPackageDigest` of the Node core answers for the same files.
    assert_eq!(
        before,
        "7adc1f0d8138f61fa86d4e6439814d360ce98184ea1f1cbc12c5aade3695ac68"
    );
    write(folder, "README.md", "notes");
    assert_eq!(digest(folder), before);
    for (file, content) in [
        ("dist/vendor/codec.wasm", "wasM"),
        ("dist/extra.mjs", ""),
        ("manifest.json", r#"{"a":1}"#),
    ] {
        write(folder, file, content);
        let after = digest(folder);
        assert_ne!(after, before, "{file}");
        before = after;
    }
}

/// Whether the last started host may start workers.
fn may_start_workers(hosts: &Hosts) -> bool {
    match hosts.launcher.specs.all().pop().expect("a host").program {
        Program::Node { permissions, .. } => permissions.expect("permissions").allow_workers,
        Program::Executable(_) => panic!("a plugin host runs in Node"),
    }
}

#[tokio::test]
async fn only_the_built_in_plugin_as_shipped_may_start_workers() {
    let (shipped, changed) = (package("export {};"), package("export { x };"));
    let trusted = TrustedWorkerPlugin {
        plugin_id: "renditions".to_owned(),
        sha256: digest(shipped.path()),
    };
    // Logs the capabilities it is offered.
    let hosts = Hosts::with_options(
        |host, message| {
            if text(message, "method") == "lifecycle.hello" {
                let hello = object(object(message, "params"), "hello");
                log(host, &json(hello, "capabilities"));
            }
            well_behaved(host, message);
        },
        |mut options| {
            options.trusted_worker_plugins.push(trusted);
            options
        },
    );
    let (shipped, changed) = (shipped.path(), changed.path());
    let missing = shipped.join("missing");
    // The built-in; the same id with other code; another id with the same code; an unreadable one.
    let cases = [
        ("renditions", shipped, true),
        ("renditions", changed, false),
        ("echo", shipped, false),
        ("renditions", &missing, false),
    ];
    for (id, location, expected) in cases {
        let location = location.to_str().expect("a readable path");
        let started = hosts.pool.activate(&spec(id, location)).await;
        started.expect("it starts");
        assert_eq!(may_start_workers(&hosts), expected, "{id} in {location}");
        let offered = format!("{:?}", hosts.events().await.last());
        assert_eq!(offered.contains("wasm.threads"), expected, "{offered}");
        hosts.pool.release(id).await;
        hosts.events.take();
    }
    // The built-in that is not as shipped is told to the owner of the server.
    let logged = hosts.logger.records.all();
    let differ = |record: &LogRecord| record.message.contains("differs from the one shipped");
    assert_eq!(logged.iter().filter(|record| differ(record)).count(), 2);
}
