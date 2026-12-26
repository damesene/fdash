//! The schema of `fdash.db`, as numbered migrations.

use rusqlite::Connection;

use super::database::{SqliteError, in_transaction};

/// Steps a resumed or retried job is told about, as the index `job_steps_recorded` holds them.
macro_rules! recorded_step {
    () => {
        "(status IN ('started', 'done', 'skipped') OR (status = 'failed' AND intent_json IS NOT NULL))"
    };
}
pub(super) use recorded_step;

/// SQL rewriting a step path column from `rootId:/rest` to `/rootId/rest`; other values stay.
macro_rules! unix_path {
    ($column:literal) => {
        concat!(
            "CASE WHEN ",
            $column,
            " GLOB '[a-z0-9]*:/*' THEN '/' || substr(",
            $column,
            ", 1, instr(",
            $column,
            ", ':') - 1) || CASE WHEN substr(",
            $column,
            ", instr(",
            $column,
            ", ':') + 1) = '/' THEN '' ELSE substr(",
            $column,
            ", instr(",
            $column,
            ", ':') + 1) END ELSE ",
            $column,
            " END"
        )
    };
}

/// Numbered schema migrations of `fdash.db` (brief 10.3, ADR-0018), applied in order at startup.
/// `MIGRATIONS[n]` takes the schema from version `n` to `n + 1`; `schema_meta` holds the version. They
/// began with the former Node core, whose files are still read. Never edit a released migration; add the next
/// one.
pub(super) const MIGRATIONS: &[&str] = &[
    "CREATE TABLE jobs (
       id TEXT PRIMARY KEY,
       kind TEXT NOT NULL,
       status TEXT NOT NULL,
       owner_id TEXT NOT NULL,
       label TEXT NOT NULL,
       plan_json TEXT,
       draft_json TEXT,
       task_json TEXT,
       progress_json TEXT NOT NULL,
       error_json TEXT,
       result_json TEXT,
       attempt INTEGER NOT NULL,
       created_at INTEGER NOT NULL,
       started_at INTEGER,
       finished_at INTEGER,
       expires_at INTEGER,
       step_ref_format INTEGER NOT NULL,
       not_resumable TEXT
     );
     CREATE INDEX jobs_owner ON jobs (owner_id, created_at);
     CREATE INDEX jobs_status ON jobs (status);
     CREATE TABLE job_steps (
       job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
       seq INTEGER NOT NULL,
       ref TEXT NOT NULL,
       operation_index INTEGER NOT NULL,
       source TEXT,
       target TEXT,
       status TEXT NOT NULL,
       bytes INTEGER NOT NULL,
       error_code TEXT,
       PRIMARY KEY (job_id, ref)
     );
     CREATE INDEX job_steps_status ON job_steps (job_id, status);
     CREATE TABLE job_logs (
       job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
       ts INTEGER NOT NULL,
       level TEXT NOT NULL,
       message TEXT NOT NULL
     );
     CREATE INDEX job_logs_job ON job_logs (job_id, ts);",
    // 1 -> 2: step paths in the Unix-like text form (ADR-0004, 2026-12-20): `media:/a` becomes
    // `/media/a`, `media:/` becomes `/media`. Only the root prefix changes; a root id has no `:`, so
    // the first `:` ends it, and a mount part (`//provider:/x`) stays as it is.
    concat!(
        "UPDATE job_steps SET source = ",
        unix_path!("source"),
        ", target = ",
        unix_path!("target"),
        ";"
    ),
    // 2 -> 3 (M5): reports of plugin tasks, removed with their job, and plugin key-value data
    // (ADR-0020: `scope` is `global` with an empty owner, or `user` with the owner's id).
    "CREATE TABLE job_reports (
       job_id TEXT PRIMARY KEY REFERENCES jobs (id) ON DELETE CASCADE,
       report_json TEXT NOT NULL
     );
     CREATE TABLE plugin_kv (
       plugin_id TEXT NOT NULL,
       scope TEXT NOT NULL,
       owner_id TEXT NOT NULL,
       key TEXT NOT NULL,
       value_json TEXT NOT NULL,
       PRIMARY KEY (plugin_id, scope, owner_id, key)
     );",
    // 3 -> 4: a failed job the user retried names its retry (owner decision 2026-12-21, domain
    // `Job::mark_retried`); older rows have none.
    "ALTER TABLE jobs ADD COLUMN retried_as TEXT;",
    // 4 -> 5: a job's label is structured data (`label_json`, `label_codec.rs`; owner decision
    // 2026-12-21). Older rows keep their text in `label` and no `label_json`; they read as a text
    // label. Newer rows keep `label` empty unless the label is such a text.
    "ALTER TABLE jobs ADD COLUMN label_json TEXT;",
    // 5 -> 6 (F-07): completed step refs are read in pages (keyset on `ref`); this partial index
    // serves them in order without reading failed steps.
    "CREATE INDEX job_steps_completed ON job_steps (job_id, ref) WHERE status IN ('done', 'skipped');",
    // 6 -> 7: steps are recorded before they begin (`started`, with what they were about to do in
    // `intent_json`), and a resume reads them with the done and skipped ones.
    "ALTER TABLE job_steps ADD COLUMN intent_json TEXT;
     DROP INDEX job_steps_completed;
     CREATE INDEX job_steps_recorded ON job_steps (job_id, ref)
       WHERE status IN ('started', 'done', 'skipped');",
    // 7 -> 8: a step that failed keeps its `intent_json`, so a retry can prove what it did before.
    concat!(
        "DROP INDEX job_steps_recorded;
         CREATE INDEX job_steps_recorded ON job_steps (job_id, ref) WHERE ",
        recorded_step!(),
        ";"
    ),
    // 8 -> 9: temporary files of ended jobs that could not be removed yet. They outlive their job, so
    // the table does not refer to it.
    "CREATE TABLE job_left_files (
       job_id TEXT NOT NULL,
       path TEXT NOT NULL,
       PRIMARY KEY (job_id, path)
     );",
    // 9 -> 10: jobs whose folders are still to be searched for temporary files, because the search was
    // cut off. The places come from the job's plan, so the mark goes with the job.
    "CREATE TABLE job_unsearched (
       job_id TEXT PRIMARY KEY REFERENCES jobs (id) ON DELETE CASCADE
     );",
    // 10 -> 11: the tasks of pages (ADR-0045) are listed and removed on their own, so whether a job is one
    // is a column: reading it from `task_json` would parse the task's input. Few rows are in the index.
    "ALTER TABLE jobs ADD COLUMN quiet INTEGER NOT NULL DEFAULT 0;
     CREATE INDEX jobs_quiet ON jobs (finished_at) WHERE quiet = 1;",
    // 11 -> 12 (ADR-0055): what an undo will need. A done step keeps its `intent_json` and says how it ended and
    // what it made; `job_folders` holds the folders a job made (with `made_json`) or removed. `marked` tells the
    // jobs that recorded all of it from their first step on, which no older one did.
    "ALTER TABLE jobs ADD COLUMN undoes TEXT;
     ALTER TABLE jobs ADD COLUMN marked INTEGER NOT NULL DEFAULT 0;
     ALTER TABLE job_steps ADD COLUMN ending TEXT;
     ALTER TABLE job_steps ADD COLUMN made_json TEXT;
     CREATE TABLE job_folders (
       job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
       operation_index INTEGER NOT NULL,
       path TEXT NOT NULL,
       made_json TEXT,
       PRIMARY KEY (job_id, operation_index, path)
     ) WITHOUT ROWID;",
];

/// Brings the schema to the latest version; a database newer than this build is refused.
pub(super) fn migrate(connection: &mut Connection) -> Result<(), SqliteError> {
    connection
        .execute_batch("CREATE TABLE IF NOT EXISTS schema_meta (version INTEGER NOT NULL)")?;
    connection.execute(
        "INSERT INTO schema_meta (version) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM schema_meta)",
        [],
    )?;
    let stored: i64 =
        connection.query_row("SELECT version FROM schema_meta", [], |row| row.get(0))?;
    let latest = MIGRATIONS.len();
    let version = usize::try_from(stored).unwrap_or(usize::MAX);
    if version > latest {
        return Err(SqliteError::new(format!(
            "fdash.db has schema version {stored}, newer than this fdash build reads ({latest})"
        )));
    }
    for (sql, next) in MIGRATIONS.iter().zip(1_i64..).skip(version) {
        in_transaction(connection, |transaction| {
            transaction.execute_batch(sql)?;
            transaction.execute("UPDATE schema_meta SET version = ?1", [next])
        })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::sync::Arc;

    use fdash_application::ports::JobRepository;
    use fdash_domain::{EntryName, Job, JobId, JobLabel, JobLabelItems, VfsPath};
    use rusqlite::Connection;

    use super::MIGRATIONS;
    use crate::server::{SqliteDatabase, SqliteJobRepository};

    /// A database of schema version `version` with one job, and what `more` adds.
    fn old_database(version: usize, more: &str) -> (tempfile::TempDir, SqliteJobRepository) {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("fdash.db");
        let connection = Connection::open(&file).unwrap();
        let schema = "CREATE TABLE schema_meta (version INTEGER NOT NULL);";
        connection.execute_batch(schema).unwrap();
        let insert = "INSERT INTO schema_meta VALUES (?1)";
        connection
            .execute(insert, [i64::try_from(version).unwrap()])
            .unwrap();
        for sql in &MIGRATIONS[..version] {
            connection.execute_batch(sql).unwrap();
        }
        let job = "INSERT INTO jobs (id, kind, status, owner_id, label, progress_json, attempt, created_at,
            step_ref_format) VALUES ('j1', 'plan', 'failed', 'alice', 'Copy \"a.txt\"', '{}', 1, 1, 1);";
        connection.execute_batch(job).unwrap();
        connection.execute_batch(more).unwrap();
        connection.close().unwrap();
        let logger = Arc::new(fdash_application::testing::RecordingLogger::default());
        let jobs = SqliteJobRepository::new(Arc::new(open(&file).unwrap()), logger);
        (folder, jobs)
    }

    fn open(file: &Path) -> Result<SqliteDatabase, super::SqliteError> {
        SqliteDatabase::open(file)
    }

    fn run<T>(case: impl Future<Output = T>) -> T {
        let runtime = tokio::runtime::Builder::new_current_thread().build();
        runtime.unwrap().block_on(case)
    }

    fn j1() -> JobId {
        JobId::parse("j1").unwrap()
    }

    #[test]
    fn steps_in_the_old_text_form_are_read_after_migrating_a_version_1_database() {
        let columns = "job_id, seq, ref, operation_index, source, target, status, bytes";
        let steps = format!(
            "INSERT INTO job_steps ({columns}) VALUES
               ('j1', 1, '0:a', 0, 'media:/a%3Ab', 'backup:/', 'done', 0),
               ('j1', 2, '0:b', 0, 'media:/a.zip//acme-zip.zip:/x/b', NULL, 'done', 0),
               ('j1', 3, '0:c', 0, '/media/c', 'work-2:/d/e', 'done', 0);"
        );
        let (_folder, jobs) = old_database(1, &steps);
        let steps = run(jobs.steps(&j1())).unwrap();
        let text = |path: &Option<VfsPath>| path.as_ref().map(ToString::to_string);
        let paths = steps
            .iter()
            .map(|step| (text(&step.source), text(&step.target)));
        let some = |text: &str| Some(text.to_owned());
        let expected = [
            (some("/media/a%3Ab"), some("/backup")),
            (some("/media/a.zip//acme-zip.zip:/x/b"), None),
            (some("/media/c"), some("/work-2/d/e")),
        ];
        assert_eq!(paths.collect::<Vec<_>>(), expected);
    }

    #[test]
    fn a_job_of_a_version_3_database_has_no_retry_and_keeps_one_from_now_on() {
        let (_folder, jobs) = old_database(3, "");
        run(async {
            let job = jobs.get(&j1()).await.unwrap();
            assert_eq!(job.retried_as, None);
            let retried_as = Some(JobId::parse("j2").unwrap());
            let retried = Job { retried_as, ..job };
            jobs.save(&retried).await.unwrap();
            assert_eq!(jobs.get(&j1()).await.unwrap(), retried);
        });
    }

    #[test]
    fn the_text_label_of_a_version_4_database_is_read_and_structured_ones_are_stored() {
        let (_folder, jobs) = old_database(4, "");
        run(async {
            let job = jobs.get(&j1()).await.unwrap();
            let text = "Copy \"a.txt\"".into();
            assert_eq!(job.label, JobLabel::Text { text });
            // Saved again, it keeps its text.
            jobs.save(&job).await.unwrap();
            assert_eq!(jobs.get(&j1()).await.unwrap(), job);
            let names = vec![EntryName::parse("a.txt").unwrap()];
            let items = JobLabelItems { names, count: 1 };
            let label = JobLabel::Delete { items };
            let job = Job { label, ..job };
            jobs.save(&job).await.unwrap();
            assert_eq!(jobs.get(&j1()).await.unwrap(), job);
        });
    }

    #[test]
    fn the_history_of_a_version_11_database_stays_and_its_jobs_have_no_marks() {
        let steps = "INSERT INTO job_steps (job_id, seq, ref, operation_index, source, target, status, bytes)
             VALUES ('j1', 1, '0:', 0, '/media/a', '/media/b', 'done', 3);";
        let (_folder, jobs) = old_database(11, steps);
        run(async {
            let job = jobs.get(&j1()).await.unwrap();
            assert!(!job.keeps_marks);
            let steps = jobs.ended_steps(&j1()).await.unwrap();
            let [(step, intent)] = <[_; 1]>::try_from(steps).unwrap();
            assert_eq!(
                (step.bytes, step.ending, step.made, intent),
                (3, None, None, None)
            );
            // Going on with it does not make its first steps known.
            jobs.save(&job).await.unwrap();
            assert_eq!(jobs.get(&j1()).await.unwrap(), job);
        });
    }

    #[test]
    fn a_database_is_migrated_once_and_a_newer_one_is_refused() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("fdash.db");
        for _ in 0..2 {
            open(&file).unwrap().close();
        }
        let connection = Connection::open(&file).unwrap();
        let version = connection.query_row("SELECT version FROM schema_meta", [], |row| row.get(0));
        assert_eq!(version, Ok(12));
        connection
            .execute("UPDATE schema_meta SET version = 99", [])
            .unwrap();
        let refused = open(&file).unwrap_err().to_string();
        let expected = "fdash.db has schema version 99, newer than this fdash build reads (12)";
        assert_eq!(refused, expected);
    }

    #[test]
    fn a_page_of_recorded_steps_is_read_from_the_index_without_sorting() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("fdash.db");
        open(&file).unwrap().close();
        let connection = Connection::open(&file).unwrap();
        let explain = concat!(
            "EXPLAIN QUERY PLAN SELECT ref FROM job_steps WHERE job_id = 'big' AND ",
            recorded_step!(),
            " AND ref > '' ORDER BY ref LIMIT 10"
        );
        let mut plan = connection.prepare(explain).unwrap();
        let details = plan.query_map([], |row| row.get("detail")).unwrap();
        let details: Vec<String> = details.map(Result::unwrap).collect();
        let details = details.join(" ");
        assert!(details.contains("job_steps_recorded"), "{details}");
        assert!(!details.contains("TEMP B-TREE"), "{details}");
    }
}
