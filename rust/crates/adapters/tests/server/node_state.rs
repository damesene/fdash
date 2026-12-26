//! Reads what the former Node core stored (`node_state.snap`, a fixed file: `rust/vectors/README.md`), stores
//! the same again and expects the same text. So a state written by that core is still read, and the stored
//! form does not change unnoticed.

use std::path::Path;
use std::sync::Arc;

use fdash_adapters::server::{
    JsonPluginSettingsRepository, JsonPluginStateRepository, JsonUserSettingsRepository,
    SqliteDatabase, SqliteJobRepository, SqlitePluginKvStore,
};

use fdash_application::ports::{
    JobListFilter, JobOwner, JobRepository, NewUserDataItem, PluginKvScope, PluginKvStore,
    PluginSettingsRepository, PluginStateRepository, RecordedStepPageRequest, UserDataStore,
    UserSettingsRepository,
};
use fdash_application::testing::RecordingLogger;
use fdash_domain::{IntendedStep, JobId, RecordedOutcome, UserId};
use fdash_json::Json;
use rusqlite::types::{Value, ValueRef};
use rusqlite::{Connection, params_from_iter};

use crate::folder::{ConfigFolder, json};
use crate::job_database::{JobDatabase, id, path};
use crate::run;
use crate::user_data::store_in;

const STATE: &str = include_str!("node_state.snap");
const VERSION_1: &str = r#""schemaVersion": 1"#;
const VERSION_2: &str = r#""schemaVersion": 2"#;

/// The settings of the snapshot without the defaults.
const CHOSEN_BY_ALICE: &str = r#"{
  "schemaVersion": 4,
  "revision": 1,
  "values": {
    "theme": "light",
    "keymap": {
      "view.refresh": [
        "F9"
      ]
    },
    "showHidden": true,
    "actionBar": {
      "browsing": [
        "view.refresh"
      ],
      "selection": [
        "entry.delete"
      ]
    },
    "homeFolder": {
      "rootId": "media",
      "segments": [
        "Movies",
        {
          "bytes": "Yv8="
        }
      ]
    }
  },
  "sets": {}
}
"#;

const CHECKSUM_SETTINGS: &str = r#"{
  "schemaVersion": 3,
  "revision": 1,
  "values": {
    "algorithm": "sha256",
    "limit": 1.5
  },
  "sets": {}
}
"#;

fn part(name: &str) -> Json {
    json(STATE).as_object().unwrap().get(name).unwrap().clone()
}

fn list(json: &Json) -> &[Json] {
    match json {
        Json::List(items) => items,
        other => panic!("not a list: {other:?}"),
    }
}

fn text(json: &Json) -> &str {
    json.as_text().unwrap().as_str().unwrap()
}

/// A database with the schema and the rows of the Node core.
fn node_database(file: &Path) {
    let raw = Connection::open(file).unwrap();
    raw.execute_batch("PRAGMA foreign_keys = OFF").unwrap();
    let schema = part("schema");
    for kind in ["table", "index"] {
        for item in list(&schema) {
            let item = item.as_object().unwrap();
            let sql = item.get("sql").unwrap();
            // SQLite makes the indexes of primary keys itself.
            if text(item.get("type").unwrap()) == kind && *sql != Json::Null {
                raw.execute_batch(text(sql)).unwrap();
            }
        }
    }
    let tables = part("tables");
    for (table, rows) in tables.as_object().unwrap() {
        let table = table.as_str().unwrap();
        for row in list(rows) {
            let row = row.as_object().unwrap();
            let columns: Vec<_> = row.iter().map(|(name, _)| name.as_str().unwrap()).collect();
            let marks = vec!["?"; columns.len()].join(", ");
            let columns = columns.join(", ");
            let values = row.iter().map(|(_, value)| match value {
                Json::Null => Value::Null,
                Json::Number(number) => Value::Integer(fdash_json::to_integer(*number).unwrap()),
                text => Value::Text(self::text(text).to_owned()),
            });
            let sql = format!("INSERT INTO {table} ({columns}) VALUES ({marks})");
            raw.execute(&sql, params_from_iter(values)).unwrap();
        }
    }
}

/// What `sql` selects as the Node test writes it.
fn rows(raw: &Connection, sql: &str) -> Json {
    let mut select = raw.prepare(sql).unwrap();
    let names: Vec<String> = select.column_names().map(Into::into).collect();
    let rows = select.query_map([], |row| {
        let columns = names.iter().enumerate().map(|(index, name)| {
            let value = match row.get_ref(index)? {
                ValueRef::Null => Json::Null,
                ValueRef::Integer(number) => Json::Number(fdash_json::from_integer(number)),
                ValueRef::Text(text) => str::from_utf8(text).unwrap().into(),
                other => panic!("no such column: {other:?}"),
            };
            Ok((name.as_str(), value))
        });
        Ok(Json::Object(columns.collect::<rusqlite::Result<_>>()?))
    });
    Json::List(rows.unwrap().collect::<rusqlite::Result<_>>().unwrap())
}

/// Every table holds the rows of the Node core, in whatever order they were stored.
fn assert_tables(raw: &Connection) {
    let sorted = |rows: &Json| {
        let mut rows: Vec<_> = list(rows).iter().map(Json::to_text).collect();
        rows.sort();
        rows
    };
    let tables = part("tables");
    for (table, expected) in tables.as_object().unwrap() {
        let table = table.as_str().unwrap();
        // The version of the schema moves on; the tests of the migrations hold it.
        if table == "schema_meta" {
            continue;
        }
        // A column that came after the Node core is not in its rows.
        let columns = list(expected).first().map_or_else(
            || "*".to_owned(),
            |row| {
                let columns = row.as_object().unwrap().iter();
                let columns: Vec<_> = columns.map(|(name, _)| name.as_str().unwrap()).collect();
                columns.join(", ")
            },
        );
        let actual = rows(raw, &format!("SELECT {columns} FROM {table}"));
        assert_eq!(sorted(&actual), sorted(expected), "{table}");
    }
}

#[test]
fn a_new_database_has_the_schema_of_a_migrated_one_of_the_node_core() {
    let folder = ConfigFolder::new();
    let file = folder.file("fdash.db");
    node_database(&file);
    let migrated = SqliteDatabase::open(&file).unwrap();
    let db = JobDatabase::new();
    let sql = "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name";
    let actual = rows(&db.raw(), sql);
    let expected = rows(&Connection::open(&file).unwrap(), sql);
    migrated.close();
    // The two sources indent the statements differently.
    let plain = |schema: &Json| {
        let text = schema.to_text().replace("\\n", " ");
        text.split_whitespace().collect::<Vec<_>>().join(" ")
    };
    assert_eq!(plain(&actual), plain(&expected));
}

#[test]
fn reads_the_jobs_of_the_node_core_and_stores_them_the_same_way() {
    let folder = ConfigFolder::new();
    let file = folder.file("fdash.db");
    node_database(&file);
    let database = Arc::new(SqliteDatabase::open(&file).unwrap());
    let node = SqliteJobRepository::new(database.clone(), Arc::new(RecordingLogger::default()));
    let own = JobDatabase::new();
    run(async {
        let all = JobListFilter {
            owner: JobOwner::All,
            statuses: None,
            limit: None,
        };
        let jobs = node.list(all).await.unwrap();
        assert_eq!(
            jobs.len(),
            list(part("tables").as_object().unwrap().get("jobs").unwrap()).len()
        );
        for job in &jobs {
            own.jobs.save(job).await.unwrap();
        }
        let failed = id("failed");
        store_steps(&node, &own.jobs, &failed).await;
        let logs = node.logs(&failed).await.unwrap();
        own.jobs.append_logs(&failed, &logs).await.unwrap();
        let report = node.report(&id("task")).await.unwrap();
        own.jobs.save_report(&id("task"), &report).await.unwrap();
        for left in node.left_files().await.unwrap() {
            own.jobs.save_left_files(&left).await.unwrap();
        }
        let user = PluginKvScope::User(UserId::parse("alice").unwrap());
        let (from, to) = (
            SqlitePluginKvStore::new(database.clone()),
            SqlitePluginKvStore::new(own.database.clone()),
        );
        for scope in [&user, &PluginKvScope::Global] {
            for key in from.list("checksum", scope, None).await.unwrap() {
                let value = from.get("checksum", scope, &key).await.unwrap().unwrap();
                to.set("checksum", scope, &key, value, u64::MAX)
                    .await
                    .unwrap();
            }
        }
    });
    assert_tables(&own.raw());
    database.close();
}

async fn store_steps(node: &SqliteJobRepository, own: &SqliteJobRepository, job: &JobId) {
    let page = RecordedStepPageRequest {
        whole_operations: false,
        after: None,
        limit: 10,
    };
    let recorded = node.recorded_steps(job, page).await.unwrap().steps;
    let begun = recorded.into_iter().filter_map(|step| {
        let RecordedOutcome::Started { target, intent } = step.outcome else {
            return None;
        };
        // A recorded step does not tell its source; the Node test names it like the target.
        let source = path(&format!(
            "/media/{}",
            target.name().unwrap().to_text().as_str()?
        ));
        Some(IntendedStep {
            operation_index: 1,
            step_ref: step.step_ref,
            source,
            target,
            intent,
        })
    });
    let begun: Vec<_> = begun.collect();
    assert_eq!(begun.len(), 2);
    own.save_intents(job, &begun).await.unwrap();
    let ended = node.steps(job).await.unwrap();
    own.save_steps(job, &ended).await.unwrap();
}

#[test]
fn reads_the_files_of_the_node_core_and_writes_them_the_same_way() {
    let (node, own) = (ConfigFolder::new(), ConfigFolder::new());
    let files = part("files");
    for (name, content) in files.as_object().unwrap() {
        node.write(name.as_str().unwrap(), text(content));
    }
    let user = UserId::parse("alice").unwrap();
    run(async {
        let settings = JsonUserSettingsRepository::new(node.path());
        let settings = settings.get(&user).await.unwrap().value;
        let target = JsonUserSettingsRepository::new(own.path());
        target.save(&user, settings, 0).await.unwrap();

        let (from, to) = (store_in(&node), store_in(&own));
        let notes = from.get_document(&user, "notes").await.unwrap().value;
        to.replace_document(&user, "notes", notes, 0).await.unwrap();
        for item in from.list_items(&user, "sets").await.unwrap() {
            let item = NewUserDataItem {
                id: item.id,
                updated_at: item.updated_at,
                value: item.value,
            };
            to.save_item(&user, "sets", item, None).await.unwrap();
        }

        let plugin = JsonPluginSettingsRepository::new(node.path());
        let settings = plugin.get("checksum").await.unwrap().value;
        let target = JsonPluginSettingsRepository::new(own.path());
        target.save("checksum", settings, 0).await.unwrap();

        let state = JsonPluginStateRepository::new(node.path());
        let records = state.load().await.unwrap().value;
        let target = JsonPluginStateRepository::new(own.path());
        target.replace(records, 0).await.unwrap();
    });
    for (name, content) in files.as_object().unwrap() {
        let name = name.as_str().unwrap();
        // Version 2 of this one also says where a plugin came from (ADR-0047); none of these came from a repository.
        let expected = match name {
            "plugins/state.json" => text(content).replacen(VERSION_1, VERSION_2, 1),
            // These two have sets since, and that of a user only what was chosen (ADR-0053).
            "users/alice/settings.json" => CHOSEN_BY_ALICE.to_owned(),
            "plugin-data/checksum/settings.json" => CHECKSUM_SETTINGS.to_owned(),
            _ => text(content).to_owned(),
        };
        assert_eq!(own.read(name), expected, "{name}");
    }
    assert_eq!(files.as_object().unwrap().len(), 5);
}
