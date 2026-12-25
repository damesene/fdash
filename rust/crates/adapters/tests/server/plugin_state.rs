//! The stored state of plugins.

use fdash_adapters::server::JsonPluginStateRepository;
use fdash_application::Revisioned;
use fdash_application::ports::{DisabledBy, PluginStateRecord, PluginStateRepository};
use fdash_domain::DomainErrorCode;
use futures_util::future::join3;

use crate::folder::{ConfigFolder, code, detail};
use crate::run;

const FILE: &str = "plugins/state.json";

fn record(id: &str) -> PluginStateRecord {
    PluginStateRecord {
        id: id.to_owned(),
        enabled: true,
        disabled_by: None,
        reason: None,
        crash_count: 0,
        installed_version: None,
        repository: None,
    }
}

#[test]
fn it_starts_empty_and_stores_records_with_the_version_and_the_next_revision() {
    let folder = ConfigFolder::new();
    let repository = JsonPluginStateRepository::new(folder.path());
    assert_eq!(run(repository.load()), Ok(Revisioned::default()));
    let records = vec![
        PluginStateRecord {
            enabled: false,
            disabled_by: Some(DisabledBy::Owner),
            ..record("checksum")
        },
        PluginStateRecord {
            enabled: false,
            disabled_by: Some(DisabledBy::Crashes),
            reason: Some("3 crashes".to_owned()),
            crash_count: 3,
            installed_version: Some("1.2.0".to_owned()),
            repository: Some("fdash".to_owned()),
            ..record("zip")
        },
    ];
    let stored = run(repository.replace(records.clone(), 0)).unwrap();
    assert_eq!(stored.revision, 1);
    assert_eq!(
        folder.json(FILE),
        concat!(
            r#"{"schemaVersion":2,"revision":1,"plugins":["#,
            r#"{"id":"checksum","enabled":false,"crashCount":0,"disabledBy":"owner"},"#,
            r#"{"id":"zip","enabled":false,"crashCount":3,"disabledBy":"crashes","reason":"3 crashes","#,
            r#""installedVersion":"1.2.0","repository":"fdash"}]}"#
        )
    );
    let reread = run(JsonPluginStateRepository::new(folder.path()).load()).unwrap();
    assert_eq!((reread.value, reread.revision), (records, 1));
}

/// What 0.9 stored stays: a plugin the owner disabled does not come back.
#[test]
fn a_file_of_the_first_version_is_read_and_its_plugins_were_uploaded() {
    let folder = ConfigFolder::new();
    let repository = JsonPluginStateRepository::new(folder.path());
    let stored = r#"{"schemaVersion":1,"revision":4,"plugins":[{"id":"zip","enabled":false,"crashCount":0,"disabledBy":"owner","installedVersion":"1.0.0"}]}"#;
    folder.write(FILE, stored);
    let read = run(repository.load()).unwrap();
    let expected = PluginStateRecord {
        enabled: false,
        disabled_by: Some(DisabledBy::Owner),
        installed_version: Some("1.0.0".to_owned()),
        ..record("zip")
    };
    assert_eq!((read.value, read.revision), (vec![expected.clone()], 4));
    run(repository.replace(vec![expected], 4)).unwrap();
    assert!(
        folder
            .json(FILE)
            .starts_with(r#"{"schemaVersion":2,"revision":5"#)
    );
}

#[test]
fn a_stale_revision_is_refused_with_the_current_one() {
    let folder = ConfigFolder::new();
    let repository = JsonPluginStateRepository::new(folder.path());
    run(repository.replace(vec![record("a")], 0)).unwrap();
    let stale = run(repository.replace(Vec::new(), 0));
    assert_eq!(code(&stale), Some(DomainErrorCode::Conflict));
    assert_eq!(detail(&stale, "currentRevision"), "1");
}

#[test]
fn an_invalid_or_newer_file_is_reported_and_never_overwritten() {
    let folder = ConfigFolder::new();
    let repository = JsonPluginStateRepository::new(folder.path());
    folder.write(FILE, "{ not json");
    let broken = run(repository.load());
    assert_eq!(code(&broken), Some(DomainErrorCode::IoError));
    assert_eq!(detail(&broken, "file"), r#""plugins/state.json""#);
    assert!(run(repository.replace(Vec::new(), 0)).is_err());
    assert_eq!(folder.read(FILE), "{ not json");
    folder.write(FILE, r#"{"schemaVersion":3,"revision":1,"plugins":[]}"#);
    let newer = detail(&run(repository.load()), "reason");
    assert!(
        newer.contains("newer than this fdash build reads"),
        "{newer}"
    );
}

#[test]
fn a_record_without_its_fields_is_refused() {
    let folder = ConfigFolder::new();
    let repository = JsonPluginStateRepository::new(folder.path());
    folder.write(FILE, r#"{"schemaVersion":1,"revision":2,"plugins":[]}"#);
    assert_eq!(run(repository.load()).unwrap().revision, 2);
    folder.write(
        FILE,
        r#"{"schemaVersion":1,"revision":2,"plugins":[{"id":"a"}]}"#,
    );
    assert_eq!(
        code(&run(repository.load())),
        Some(DomainErrorCode::IoError)
    );
}

#[test]
fn concurrent_changes_are_written_one_after_another() {
    let folder = ConfigFolder::new();
    let repository = JsonPluginStateRepository::new(folder.path());
    let replace = |base| repository.replace(Vec::new(), base);
    let (first, second, third) = run(join3(replace(0), replace(1), replace(2)));
    let revisions = [first, second, third].map(|stored| stored.unwrap().revision);
    assert_eq!(revisions, [1, 2, 3]);
}
