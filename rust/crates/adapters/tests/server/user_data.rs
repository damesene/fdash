//! Counterpart of `packages/adapters-node/src/storage/json-user-data-store.test.ts`.

use std::sync::Arc;

use fdash_adapters::server::{JsonUserDataStore, JsonUserDataStoreOptions};
use fdash_application::ports::{LogLevel, NewUserDataItem, UserDataItem, UserDataStore};
use fdash_application::testing::RecordingLogger;
use fdash_contracts::{Field, OtherFields, Schema, UserDataDefinition, UserDataShape, normalize};
use fdash_domain::{DomainError, DomainErrorCode, UserId};
use fdash_json::Json;
use futures_util::future::join_all;

use crate::folder::{ConfigFolder, code, detail, json};
use crate::run;

static TEXT: Schema = Schema::Text {
    format: None,
    checks: &[],
};

static NOTES: UserDataDefinition = UserDataDefinition {
    key: "notes",
    shape: UserDataShape::Document,
    schema: &Schema::List {
        item: &TEXT,
        checks: &[],
    },
    normalize: normalize::<Json>,
    schema_version: 2,
    max_items: None,
    max_value_bytes: None,
    empty: Some("[]"),
};

static SETS: UserDataDefinition = UserDataDefinition {
    key: "sets",
    shape: UserDataShape::Collection,
    schema: &Schema::Object {
        fields: &[Field {
            name: "name",
            required: true,
            schema: &TEXT,
        }],
        others: OtherFields::Dropped,
    },
    normalize: normalize::<Json>,
    schema_version: 1,
    max_items: Some(2),
    max_value_bytes: None,
    empty: None,
};

/// A store of the notes and the sets.
pub(crate) fn store_in(folder: &ConfigFolder) -> JsonUserDataStore {
    store_with(folder, Arc::default())
}

fn store_with(folder: &ConfigFolder, logger: Arc<RecordingLogger>) -> JsonUserDataStore {
    JsonUserDataStore::new(JsonUserDataStoreOptions {
        folder: folder.path().to_owned(),
        definitions: vec![&NOTES, &SETS],
        logger,
        core_files: vec!["settings.json".to_owned()],
    })
}

struct Setup {
    folder: ConfigFolder,
    logger: Arc<RecordingLogger>,
    owner: UserId,
}

impl Setup {
    fn new() -> Self {
        Self {
            folder: ConfigFolder::new(),
            logger: Arc::default(),
            owner: UserId::owner(),
        }
    }

    /// A store as after a start.
    fn store(&self) -> JsonUserDataStore {
        store_with(&self.folder, self.logger.clone())
    }

    fn file(&self, name: &str) -> String {
        format!("users/{}/{name}", self.owner)
    }

    fn write(&self, name: &str, text: &str) {
        self.folder.write(&self.file(name), text);
    }

    /// The notes as JSON text with their revision.
    fn notes(&self) -> Result<(String, u64), DomainError> {
        let notes = run(self.store().get_document(&self.owner, "notes"))?;
        Ok((notes.value.to_text(), notes.revision))
    }

    fn replace_notes(&self, value: &str, base: u64) -> Result<u64, DomainError> {
        let store = self.store();
        let stored = run(store.replace_document(&self.owner, "notes", json(value), base))?;
        assert_eq!(stored.value, json(value));
        Ok(stored.revision)
    }

    fn save_set(
        &self,
        id: &str,
        name: &str,
        updated_at: i64,
        base: Option<u64>,
    ) -> Result<UserDataItem, DomainError> {
        let item = NewUserDataItem {
            id: id.to_owned(),
            updated_at,
            value: json(&format!(r#"{{"name":"{name}"}}"#)),
        };
        run(self.store().save_item(&self.owner, "sets", item, base))
    }

    /// The files that warnings name.
    fn warned_files(&self) -> Vec<String> {
        let records = self.logger.records.all().into_iter();
        let warnings = records.filter(|record| record.level == LogLevel::Warn);
        let files = warnings.filter_map(|record| Some(record.fields.get("file")?.to_text()));
        files.collect()
    }
}

#[test]
fn a_document_is_kept_with_its_revision_and_read_back_after_a_restart() {
    let test = Setup::new();
    assert_eq!(test.notes(), Ok(("[]".to_owned(), 0)));
    assert_eq!(test.replace_notes(r#"["a"]"#, 0), Ok(1));
    assert_eq!(
        test.folder.json(&test.file("notes.json")),
        r#"{"schemaVersion":2,"revision":1,"value":["a"]}"#
    );
    assert_eq!(test.notes(), Ok((r#"["a"]"#.to_owned(), 1)));
    let stale = test.replace_notes(r#"["b"]"#, 0);
    assert_eq!(code(&stale), Some(DomainErrorCode::Conflict));
    assert_eq!(detail(&stale, "currentRevision"), "1");
}

#[test]
fn a_deleted_and_created_item_never_repeats_a_revision() {
    let test = Setup::new();
    let created = test.save_set("a", "A", 5, None).unwrap();
    let expected = UserDataItem {
        id: "a".to_owned(),
        revision: 1,
        updated_at: 5,
        value: json(r#"{"name":"A"}"#),
    };
    assert_eq!(created, expected);
    run(test.store().delete_item(&test.owner, "sets", "a", 1)).unwrap();
    assert_eq!(test.save_set("a", "A", 6, None).unwrap().revision, 2);
    let conflict = Some(DomainErrorCode::Conflict);
    assert_eq!(code(&test.save_set("a", "B", 7, Some(1))), conflict);
    let missing = test.save_set("b", "B", 7, Some(1));
    assert_eq!(code(&missing), Some(DomainErrorCode::NotFound));
    assert_eq!(code(&test.save_set("a", "B", 7, None)), conflict);
    let items = run(test.store().list_items(&test.owner, "sets")).unwrap();
    let items: Vec<_> = items
        .iter()
        .map(|item| (&*item.id, item.revision))
        .collect();
    assert_eq!(items, [("a", 2)]);
}

#[test]
fn an_item_past_the_limit_of_the_key_is_refused() {
    let test = Setup::new();
    for id in ["a", "b"] {
        test.save_set(id, id, 0, None).unwrap();
    }
    let third = test.save_set("c", "c", 0, None);
    assert_eq!(code(&third), Some(DomainErrorCode::ValidationError));
    assert_eq!(detail(&third, "limit"), "2");
}

#[test]
fn a_key_that_is_not_declared_and_the_wrong_shape_are_refused() {
    let test = Setup::new();
    let not_found = Some(DomainErrorCode::NotFound);
    let unknown = run(test.store().get_document(&test.owner, "other"));
    assert_eq!(code(&unknown), not_found);
    let shape = run(test.store().list_items(&test.owner, "notes"));
    assert_eq!(code(&shape), not_found);
}

#[test]
fn a_file_of_an_older_version_is_moved_aside_with_a_warning() {
    let test = Setup::new();
    let older = r#"{"schemaVersion":1,"revision":4,"notes":["old"]}"#;
    test.write("notes.json", older);
    assert_eq!(test.notes(), Ok(("[]".to_owned(), 0)));
    assert!(!test.folder.exists(&test.file("notes.json")));
    assert_eq!(test.folder.read(&test.file("notes.json.old")), older);
    assert_eq!(test.warned_files(), [r#""users/owner/notes.json.old""#]);
}

#[test]
fn a_newer_or_an_invalid_file_is_refused_and_not_replaced() {
    let test = Setup::new();
    test.write(
        "notes.json",
        r#"{"schemaVersion":3,"revision":1,"value":[]}"#,
    );
    let newer = test.notes();
    assert_eq!(code(&newer), Some(DomainErrorCode::IoError));
    assert_eq!(detail(&newer, "file"), r#""users/owner/notes.json""#);
    let invalid = r#"{"schemaVersion":2,"revision":1,"value":[1]}"#;
    test.write("notes.json", invalid);
    let replaced = test.replace_notes(r#"["a"]"#, 1);
    assert_eq!(code(&replaced), Some(DomainErrorCode::IoError));
    assert_eq!(test.folder.read(&test.file("notes.json")), invalid);
}

#[test]
fn a_start_checks_every_file_and_only_reports_those_of_unknown_keys() {
    let test = Setup::new();
    let sets = |value: &str| {
        let item = format!(r#"{{"id":"a","revision":1,"updatedAt":0,"value":{value}}}"#);
        let content = format!(r#"{{"schemaVersion":1,"revision":1,"value":[{item}]}}"#);
        test.write("sets.json", &content);
    };
    test.write("settings.json", "{}");
    test.write(
        "removed-feature.json",
        r#"{"schemaVersion":1,"revision":1,"value":1}"#,
    );
    sets(r#"{"name":"A"}"#);
    run(test.store().verify_all()).unwrap();
    assert_eq!(
        test.warned_files(),
        [r#""users/owner/removed-feature.json""#]
    );
    assert!(test.folder.exists(&test.file("removed-feature.json")));
    sets("{}");
    let broken = run(test.store().verify_all());
    assert_eq!(code(&broken), Some(DomainErrorCode::IoError));
}

#[test]
fn the_changes_of_one_user_and_key_run_one_after_another() {
    let test = Setup::new();
    let store = test.store();
    let replace = |_| store.replace_document(&test.owner, "notes", json(r#"["x"]"#), 0);
    let results = run(join_all((0..3).map(replace)));
    assert_eq!(results.iter().filter(|result| result.is_ok()).count(), 1);
}
