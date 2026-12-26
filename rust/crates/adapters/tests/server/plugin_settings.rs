//! The settings of plugins in JSON files.

use fdash_adapters::server::JsonPluginSettingsRepository;
use fdash_application::ports::PluginSettingsRepository;
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::Json;

use crate::folder::{ConfigFolder, code, detail, settings as document};
use crate::run;

const FILE: &str = "plugin-data/checksum/settings.json";

/// The settings of a plugin for Everywhere as JSON text, with their revision.
fn get(folder: &ConfigFolder, id: &str) -> Result<(String, u64), DomainError> {
    let settings = run(JsonPluginSettingsRepository::new(folder.path()).get(id))?;
    Ok((
        Json::Object(settings.value.values).to_text(),
        settings.revision,
    ))
}

#[test]
fn it_starts_empty_and_writes_a_versioned_file_per_plugin() {
    let folder = ConfigFolder::new();
    let settings = JsonPluginSettingsRepository::new(folder.path());
    assert_eq!(get(&folder, "checksum"), Ok(("{}".to_owned(), 0)));
    let first = document(r#"{"algorithm":"sha256","old":1}"#, "{}");
    run(settings.save("checksum", first, 0)).unwrap();
    let (values, phone) = (
        r#"{"algorithm":"sha256","verbose":true}"#,
        r#"{"verbose":false}"#,
    );
    let second = document(values, phone);
    let updated = run(settings.save("checksum", second.clone(), 1)).unwrap();
    assert_eq!((updated.value, updated.revision), (second.clone(), 2));
    let sets = format!(r#""values":{values},"sets":{{"phone":{phone}}}"#);
    let stored = format!(r#"{{"schemaVersion":3,"revision":2,{sets}}}"#);
    assert_eq!(folder.json(FILE), stored);
    let reread = JsonPluginSettingsRepository::new(folder.path());
    assert_eq!(run(reread.get("checksum")).unwrap().value, second);
}

#[test]
fn a_change_based_on_an_old_revision_is_refused_and_writes_nothing() {
    let folder = ConfigFolder::new();
    let settings = JsonPluginSettingsRepository::new(folder.path());
    run(settings.save("checksum", document(r#"{"a":1}"#, "{}"), 0)).unwrap();
    let stale = run(settings.save("checksum", document(r#"{"a":2}"#, "{}"), 0));
    assert_eq!(code(&stale), Some(DomainErrorCode::Conflict));
    assert_eq!(detail(&stale, "currentRevision"), "1");
    assert_eq!(get(&folder, "checksum"), Ok((r#"{"a":1}"#.to_owned(), 1)));
}

#[test]
fn a_version_2_file_is_what_holds_everywhere() {
    let folder = ConfigFolder::new();
    let content = r#"{"schemaVersion":2,"revision":7,"values":{"year":1}}"#;
    folder.write(FILE, content);
    let settings = JsonPluginSettingsRepository::new(folder.path());
    let read = run(settings.get("checksum")).unwrap();
    let expected = document(r#"{"year":1}"#, "{}");
    assert_eq!((read.value, read.revision), (expected, 7));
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
    run(settings.save("checksum", document(r#"{"a":1}"#, "{}"), 0)).unwrap();
    folder.write(FILE, "{ broken");
    let broken = run(settings.save("checksum", document(r#"{"a":2}"#, "{}"), 1));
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
        r#"{"schemaVersion": 3, "revision": 1, "values": {}, "sets": "sk-secret123"}"#,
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
