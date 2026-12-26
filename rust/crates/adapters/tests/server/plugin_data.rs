//! The key-value data and the reports of plugins in SQLite.

use fdash_adapters::server::SqlitePluginKvStore;
use fdash_application::plugins::{ColumnType, ReportCell, ReportColumn, ReportTable};
use fdash_application::ports::{JobRepository, PluginKvScope, PluginKvStore};
use fdash_domain::{
    DeviceKind, DomainErrorCode, Job, JobLabel, JobReport, JobResult, JobStatus, JobTask, UserId,
    create_plugin_task_job,
};
use fdash_json::WireText;

use crate::folder::{code, json};
use crate::job_database::{JobDatabase, new_job};
use crate::run;

fn user(id: &str) -> PluginKvScope {
    PluginKvScope::User(UserId::parse(id).unwrap())
}

#[test]
fn every_entry_of_one_plugin_is_deleted_in_every_scope_and_only_its_own() {
    run(async {
        let db = JobDatabase::new();
        let store = SqlitePluginKvStore::new(db.database.clone());
        let (user, global) = (user("owner"), PluginKvScope::Global);
        for (plugin, scope, key, value) in [
            ("movies", &user, "a", 1_u32),
            ("movies", &global, "b", 2_u32),
            ("other", &global, "b", 3_u32),
        ] {
            store
                .set(plugin, scope, &key.into(), value.into(), u64::MAX)
                .await
                .unwrap();
        }
        store.delete_plugin("movies").await.unwrap();
        assert_eq!(store.list("movies", &user, None).await, Ok(vec![]));
        assert_eq!(store.list("movies", &global, None).await, Ok(vec![]));
        let other = store.get("other", &global, &"b".into()).await;
        assert_eq!(other, Ok(Some(3_u32.into())));
    });
}

#[test]
fn data_is_kept_apart_per_plugin_scope_and_owner_after_a_reopen() {
    run(async {
        let mut db = JobDatabase::new();
        let (owner, global) = (user("owner"), PluginKvScope::Global);
        let last = WireText::from("last");
        let value = json(r#"{"algorithm":"sha256","n":2}"#);
        let store = SqlitePluginKvStore::new(db.database.clone());
        for (plugin, scope, key, value) in [
            ("checksum", &owner, "last", value.clone()),
            ("checksum", &global, "last", "global".into()),
            ("checksum", &owner, "a%_", 1_u32.into()),
            ("other", &owner, "last", "other plugin".into()),
        ] {
            store
                .set(plugin, scope, &key.into(), value, u64::MAX)
                .await
                .unwrap();
        }
        db.reopen();
        let store = SqlitePluginKvStore::new(db.database.clone());
        let get = async |scope: &PluginKvScope| store.get("checksum", scope, &last).await;
        assert_eq!(get(&owner).await, Ok(Some(value)));
        assert_eq!(get(&global).await, Ok(Some("global".into())));
        assert_eq!(get(&user("bob")).await, Ok(None));
        let keys = async |prefix: Option<&str>| {
            let prefix = prefix.map(WireText::from);
            store
                .list("checksum", &owner, prefix.as_ref())
                .await
                .unwrap()
        };
        assert_eq!(keys(None).await, ["a%_".into(), last.clone()]);
        assert_eq!(keys(Some("a%")).await, [WireText::from("a%_")]);
        store.delete("checksum", &owner, &last).await.unwrap();
        assert_eq!(get(&owner).await, Ok(None));
    });
}

#[test]
fn the_report_of_a_task_is_stored_and_removed_with_its_job() {
    let column = |id: &str, title: &str, kind| ReportColumn {
        id: id.into(),
        title: title.into(),
        kind,
    };
    let row = |name: &str, size| {
        let cells = [("name", ReportCell::Text(name.into())), ("size", size)];
        cells
            .map(|(id, cell)| (WireText::from(id), cell))
            .into_iter()
            .collect()
    };
    let report = ReportTable {
        title: Some("SHA-256".into()),
        columns: vec![
            column("name", "Name", ColumnType::Text),
            column("size", "Size", ColumnType::Number),
        ],
        rows: vec![
            row("a.txt", ReportCell::Number(1.0)),
            row("b.txt", ReportCell::Null),
        ],
    };
    let task = JobTask {
        plugin_id: "checksum".to_owned(),
        task_name: "hash".to_owned(),
        input: json(r#"{"files":2}"#),
        plugin_version: "1.2.0".to_owned(),
        is_quiet: true,
        device: Some(DeviceKind::Phone),
    };
    let label = JobLabel::Plugin {
        plugin_id: "checksum".to_owned(),
        command_id: None,
        title: "Hash".into(),
        items: None,
    };
    let job = Job {
        status: JobStatus::Succeeded,
        result: Some(JobResult {
            plan_id: None,
            report: Some(JobReport {
                title: Some("SHA-256".into()),
                rows: 2,
            }),
            items_skipped: None,
            warnings: None,
        }),
        ..create_plugin_task_job(new_job("job-1", "owner", 1), task, label)
    };
    run(async {
        let db = JobDatabase::new();
        db.jobs.save(&job).await.unwrap();
        let missing = db.jobs.report(&job.id).await;
        assert_eq!(code(&missing), Some(DomainErrorCode::NotFound));
        db.jobs.save_report(&job.id, &report).await.unwrap();
        assert_eq!(db.jobs.report(&job.id).await.unwrap(), report);
        assert_eq!(db.jobs.get(&job.id).await.unwrap(), job);
        db.jobs.delete(&job.id).await.unwrap();
        let gone = db.jobs.report(&job.id).await;
        assert_eq!(code(&gone), Some(DomainErrorCode::NotFound));
    });
}

#[test]
fn all_data_of_a_plugin_has_one_limit_that_counts_keys_and_what_is_overwritten() {
    run(async {
        let mut db = JobDatabase::new();
        let (owner, global) = (user("owner"), PluginKvScope::Global);
        let mut store = SqlitePluginKvStore::new(db.database.clone());
        // Ten bytes with its key and the quotes of the text.
        let ten = || "\u{e9}12345".into();
        for (scope, key) in [(&owner, "a"), (&global, "b")] {
            assert_eq!(
                store.set("p", scope, &key.into(), ten(), 20).await,
                Ok(true)
            );
        }
        let third = async |store: &SqlitePluginKvStore, limit| {
            store.set("p", &owner, &"c".into(), ten(), limit).await
        };
        assert_eq!(third(&store, 29).await, Ok(false));
        assert_eq!(store.get("p", &owner, &"c".into()).await, Ok(None));
        // Another plugin has a limit of its own.
        assert_eq!(
            store.set("q", &owner, &"c".into(), ten(), 10).await,
            Ok(true)
        );
        // The count survives a restart; the same size again and a smaller value are taken even over the limit.
        db.reopen();
        store = SqlitePluginKvStore::new(db.database.clone());
        assert_eq!(third(&store, 29).await, Ok(false));
        assert_eq!(
            store.set("p", &owner, &"a".into(), ten(), 5).await,
            Ok(true)
        );
        assert_eq!(
            store.set("p", &owner, &"a".into(), 1_u32.into(), 5).await,
            Ok(true)
        );
        assert_eq!(third(&store, 22).await, Ok(true));
        assert_eq!(third(&store, 22).await, Ok(true));
        store.delete("p", &global, &"b".into()).await.unwrap();
        store.delete("p", &global, &"b".into()).await.unwrap();
        let next = store.set("p", &owner, &"d".into(), ten(), 22).await;
        assert_eq!(next, Ok(true));
        store.delete_plugin("p").await.unwrap();
        assert_eq!(third(&store, 10).await, Ok(true));
    });
}
