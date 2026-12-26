//! The stored indexes of plugin repositories.

use std::sync::Arc;

use fdash_application::testing::RecordingLogger;
use fdash_json::Json;

use super::fakes::{indexed_plugin, offered_version, plugin_index, withdrawn_version};
use crate::io::JsonPluginIndexStore;
use crate::rules::{PluginIndexStore as _, StoredIndex};

const FILE: &str = "plugins/repositories.json";

fn run<T>(case: impl Future<Output = T>) -> T {
    let runtime = tokio::runtime::Builder::new_current_thread().build();
    runtime.unwrap().block_on(case)
}

fn stored(repository: &str) -> StoredIndex {
    let versions = vec![
        offered_version("1.0.0", "^0.6.0"),
        withdrawn_version("0.9.0", "It lost files."),
    ];
    StoredIndex {
        repository: repository.to_owned(),
        url: format!("https://{repository}.example/index.json"),
        etag: Some(r#"W/"1""#.to_owned()),
        read_at: 1_000,
        index: plugin_index(vec![indexed_plugin("tidy", versions)]),
    }
}

#[test]
#[expect(clippy::disallowed_methods, reason = "a test reads the file")]
fn keeps_the_indexes_across_a_start() {
    let folder = tempfile::tempdir().unwrap();
    let store = |logger| JsonPluginIndexStore::new(folder.path(), logger);
    let logger = Arc::new(RecordingLogger::default());
    assert_eq!(run(store(logger.clone()).load()), []);
    let indexes = vec![stored("fdash"), stored("other")];
    run(store(logger.clone()).save(indexes.clone())).unwrap();
    let text = std::fs::read_to_string(folder.path().join(FILE)).unwrap();
    let text = Json::parse(&text).unwrap().to_text();
    assert!(text.starts_with(r#"{"schemaVersion":1,"repositories":[{"id":"fdash""#));
    assert_eq!(run(store(logger.clone()).load()), indexes);
    assert!(logger.records.is_empty());
}

/// It is only a copy of what the repositories say, so it never stops anything.
#[test]
#[expect(clippy::disallowed_methods, reason = "a test writes the file")]
fn an_unreadable_file_counts_as_nothing_and_is_replaced() {
    let folder = tempfile::tempdir().unwrap();
    for content in [
        "{ not json",
        r#"{"schemaVersion":9}"#,
        r#"{"schemaVersion":1}"#,
    ] {
        std::fs::create_dir_all(folder.path().join("plugins")).unwrap();
        std::fs::write(folder.path().join(FILE), content).unwrap();
        let logger = Arc::new(RecordingLogger::default());
        let store = JsonPluginIndexStore::new(folder.path(), logger.clone());
        assert_eq!(run(store.load()), []);
        assert_eq!(logger.records.len(), 1, "{content}");
        run(store.save(vec![stored("fdash")])).unwrap();
        assert_eq!(run(store.load()).len(), 1);
    }
}
