//! Counterpart of `packages/adapters-node/src/plugins/json-plugin-settings-repository.test.ts`.

use fdash_adapters::server::JsonPluginSettingsRepository;
use fdash_application::ports::{PluginSettingsChange, PluginSettingsRepository};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::Json;

use crate::folder::{ConfigFolder, code, detail, json};
use crate::run;

const FILE: &str = "plugin-data/checksum/settings.json";

/// The change that sets the fields of a JSON object.
fn change(set: &str, remove: &[&str]) -> PluginSettingsChange {
    PluginSettingsChange {
        set: json(set).as_object().unwrap().clone(),
        remove: remove.iter().map(|key| (*key).into()).collect(),
    }
}

/// The settings of a plugin as JSON text, with their revision.
fn get(folder: &ConfigFolder, id: &str) -> Result<(String, u64), DomainError> {
    let settings = run(JsonPluginSettingsRepository::new(folder.path()).get(id))?;
    Ok((Json::Object(settings.value).to_text(), settings.revision))
}

#[test]
fn it_starts_empty_merges_updates_and_writes_a_versioned_file_per_plugin() {
    let folder = ConfigFolder::new();
    let settings = JsonPluginSettingsRepository::new(folder.path());
    assert_eq!(get(&folder, "checksum"), Ok(("{}".to_owned(), 0)));
    let first = change(r#"{"algorithm":"sha256","old":1}"#, &[]);
    run(settings.update("checksum", first, 0)).unwrap();
    let second = change(r#"{"verbose":true}"#, &["old"]);
    let updated = run(settings.update("checksum", second, 1)).unwrap();
    let merged = r#"{"algorithm":"sha256","verbose":true}"#;
    assert_eq!(Json::Object(updated.value).to_text(), merged);
    assert_eq!(updated.revision, 2);
    assert_eq!(
        folder.json(FILE),
        format!(r#"{{"schemaVersion":2,"revision":2,"values":{merged}}}"#)
    );
    assert_eq!(get(&folder, "checksum"), Ok((merged.to_owned(), 2)));
}

#[test]
fn a_change_based_on_an_old_revision_is_refused_and_writes_nothing() {
    let folder = ConfigFolder::new();
    let settings = JsonPluginSettingsRepository::new(folder.path());
    run(settings.update("checksum", change(r#"{"a":1}"#, &[]), 0)).unwrap();
    let stale = run(settings.update("checksum", change(r#"{"a":2}"#, &[]), 0));
    assert_eq!(code(&stale), Some(DomainErrorCode::Conflict));
    assert_eq!(detail(&stale, "currentRevision"), "1");
    assert_eq!(get(&folder, "checksum"), Ok((r#"{"a":1}"#.to_owned(), 1)));
}

#[test]
fn a_version_1_file_is_revision_1() {
    let folder = ConfigFolder::new();
    folder.write(
        "plugin-data/movies/settings.json",
        r#"{"schemaVersion":1,"values":{"year":1}}"#,
    );
    assert_eq!(get(&folder, "movies"), Ok((r#"{"year":1}"#.to_owned(), 1)));
}

#[test]
fn an_invalid_id_is_refused_and_an_unreadable_file_never_replaced() {
    let folder = ConfigFolder::new();
    let settings = JsonPluginSettingsRepository::new(folder.path());
    assert!(get(&folder, "../escape").is_err());
    run(settings.update("checksum", change(r#"{"a":1}"#, &[]), 0)).unwrap();
    folder.write(FILE, "{ broken");
    let broken = run(settings.update("checksum", change(r#"{"a":2}"#, &[]), 1));
    assert_eq!(code(&broken), Some(DomainErrorCode::IoError));
    assert_eq!(folder.read(FILE), "{ broken");
}

/// The text of a broken file must not reach the API (M5-28).
#[test]
fn a_broken_file_is_reported_without_any_of_its_text() {
    let contents = [
        r#"{"apiKey": sk-secret123}"#,
        r#"{"schemaVersion": 2, "revision": 1, "values": {"apiKey": "sk-secret123"}, }"#,
        r#"{"schemaVersion": 2, "revision": "sk-secret123", "values": {}}"#,
    ];
    for content in contents {
        let folder = ConfigFolder::new();
        folder.write(FILE, content);
        let read = get(&folder, "checksum");
        assert_eq!(code(&read), Some(DomainErrorCode::IoError), "{content}");
        let error = format!("{read:?}");
        assert!(!error.contains("secr"), "{error}");
        assert!(error.contains("settings.json"), "{error}");
    }
}
