//! Counterpart of the setup in
//! `packages/adapters-node/src/persistence/sqlite/sqlite-job-repository.test.ts`.

use std::sync::Arc;

use fdash_adapters::server::{SqliteDatabase, SqliteJobRepository};
use fdash_domain::{
    ConflictPolicy, EntryName, FileContent, Job, JobId, JobLabel, JobLabelItems, NewJob, Operation,
    Plan, PlanId, PlanOrigin, UserId, create_plan_job,
};
use rusqlite::Connection;
use rusqlite::types::FromSql;

use crate::folder::ConfigFolder;

use fdash_application::testing::RecordingLogger;
pub(crate) use fdash_application::testing::test_path as path;

pub(crate) fn id(text: &str) -> JobId {
    JobId::parse(text).unwrap()
}

pub(crate) fn name(text: &str) -> EntryName {
    EntryName::parse(text).unwrap()
}

/// A name that is not UTF-8 must survive storage unchanged (G15).
pub(crate) fn byte_name() -> EntryName {
    EntryName::from_bytes(b"b\xff").unwrap()
}

pub(crate) fn items(names: &[EntryName], count: usize) -> JobLabelItems {
    JobLabelItems {
        names: names.to_vec(),
        count,
    }
}

pub(crate) fn new_job(id: &str, owner: &str, now: i64) -> NewJob {
    NewJob {
        id: self::id(id),
        owner_id: UserId::parse(owner).unwrap(),
        now,
    }
}

/// A queued job with one operation of several kinds.
pub(crate) fn plan_job(id: &str) -> Job {
    owned_job(id, "alice", 1)
}

pub(crate) fn owned_job(id: &str, owner: &str, now: i64) -> Job {
    let plan = Plan {
        id: PlanId::parse(&format!("plan-{id}")).unwrap(),
        title: "Mixed".into(),
        origin: PlanOrigin::Core,
        operations: vec![
            Operation::Copy {
                from: path("/media/a.txt"),
                to: path("/backup/a.txt"),
            },
            Operation::Rename {
                path: path("/media/b"),
                new_name: byte_name(),
            },
            Operation::WriteFile {
                path: path("/media/x.nfo"),
                content: FileContent::new(vec![1, 2, 3]),
            },
            Operation::Delete {
                path: path("/media/old").child(&byte_name()),
            },
        ],
        conflict_policy: ConflictPolicy::Rename,
    };
    create_plan_job(new_job(id, owner, now), Arc::new(plan), None)
}

/// A job with `label` and nothing to do.
pub(crate) fn labelled(id: &str, label: JobLabel) -> Job {
    Job {
        label,
        ..plan_job(id)
    }
}

/// A database of one test, and a second connection to look at and damage what it holds.
pub(crate) struct JobDatabase {
    folder: ConfigFolder,
    pub(crate) database: Arc<SqliteDatabase>,
    pub(crate) jobs: SqliteJobRepository,
    pub(crate) logger: Arc<RecordingLogger>,
}

impl JobDatabase {
    pub(crate) fn new() -> Self {
        let folder = ConfigFolder::new();
        let logger = Arc::new(RecordingLogger::default());
        let database = Arc::new(SqliteDatabase::open(&folder.file("fdash.db")).unwrap());
        Self {
            jobs: SqliteJobRepository::new(database.clone(), logger.clone()),
            logger,
            database,
            folder,
        }
    }

    pub(crate) fn reopen(&mut self) {
        self.database.close();
        self.database = Arc::new(SqliteDatabase::open(&self.folder.file("fdash.db")).unwrap());
        self.jobs = SqliteJobRepository::new(self.database.clone(), self.logger.clone());
    }

    pub(crate) fn raw(&self) -> Connection {
        Connection::open(self.folder.file("fdash.db")).unwrap()
    }

    pub(crate) fn execute(&self, sql: &str) {
        self.raw().execute(sql, []).unwrap();
    }

    /// The one value `sql` selects.
    pub(crate) fn value<T: FromSql>(&self, sql: &str) -> T {
        self.raw().query_row(sql, [], |row| row.get(0)).unwrap()
    }
}

impl Drop for JobDatabase {
    /// An open file cannot be removed with its folder on Windows.
    fn drop(&mut self) {
        self.database.close();
    }
}
