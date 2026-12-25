//! The stored indexes of plugin repositories.

use std::sync::Arc;

use fdash_adapters::server::JsonPluginIndexStore;
use fdash_application::ports::{PluginIndexStore as _, StoredIndex};
use fdash_application::testing::{
    RecordingLogger, indexed_plugin, offered_version, plugin_index, withdrawn_version,
};

use crate::folder::ConfigFolder;
use crate::run;

const FILE: &str = "plugins/repositories.json";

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
fn keeps_the_indexes_across_a_start() {
    let folder = ConfigFolder::new();
    let store = |logger| JsonPluginIndexStore::new(folder.path(), logger);
    let logger = Arc::new(RecordingLogger::default());
    assert_eq!(run(store(logger.clone()).load()), []);
    let indexes = vec![stored("fdash"), stored("other")];
    run(store(logger.clone()).save(indexes.clone())).unwrap();
    assert!(
        folder
            .json(FILE)
            .starts_with(r#"{"schemaVersion":1,"repositories":[{"id":"fdash""#)
    );
    assert_eq!(run(store(logger.clone()).load()), indexes);
    assert!(logger.records.is_empty());
}

/// It is only a copy of what the repositories say, so it never stops anything.
#[test]
fn an_unreadable_file_counts_as_nothing_and_is_replaced() {
    let folder = ConfigFolder::new();
    for content in [
        "{ not json",
        r#"{"schemaVersion":9}"#,
        r#"{"schemaVersion":1}"#,
    ] {
        folder.write(FILE, content);
        let logger = Arc::new(RecordingLogger::default());
        let store = JsonPluginIndexStore::new(folder.path(), logger.clone());
        assert_eq!(run(store.load()), []);
        assert_eq!(logger.records.len(), 1, "{content}");
        run(store.save(vec![stored("fdash")])).unwrap();
        assert_eq!(run(store.load()).len(), 1);
    }
}
