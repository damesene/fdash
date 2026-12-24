//! Counterpart of `packages/adapters-node/src/persistence/sqlite/sqlite-job-repository.ts`.

use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::plugins::ReportTable;
use fdash_application::ports::{
    JobListFilter, JobLogEntry, JobOwner, JobRepository, LeftFiles, LogLevel, RecordedStepPage,
    RecordedStepPageRequest,
};
use fdash_domain::{DomainError, DomainErrorCode, IntendedStep, Job, JobId, JobStep};
use fdash_json::WireText;
use rusqlite::{OptionalExtension as _, params, params_from_iter};

use super::database::{SqliteDatabase, SqliteError};
use super::job_row::{find_job, integer, job_from_row, named, save_job};
use super::left_files::{forget_left_files, read_left_files, save_left_files};
use super::migrations::recorded_step;
use super::report_codec::{report_from_column, report_to_column};
use super::step_intent_codec::intent_to_column;
use super::step_row::{recorded_step_from_row, step_from_row};

/// Log lines kept per job; older lines are dropped.
pub const MAX_LOG_LINES_PER_JOB: usize = 1000;

/// Jobs, their steps and logs in SQLite (brief 10.3). JSON columns are versioned formats
/// (ADR-0018): a job whose plan, draft or task cannot be decoded is still listed, marked
/// `not_resumable` with the reason, so startup never stops on it. Rows are encoded and decoded on the
/// thread of the database: a plan can have 50,000 operations.
#[derive(Debug)]
pub struct SqliteJobRepository {
    database: Arc<SqliteDatabase>,
}

impl SqliteJobRepository {
    pub fn new(database: Arc<SqliteDatabase>) -> Self {
        Self { database }
    }

    /// Ended steps of a job in order (for the job details view and tests).
    pub async fn steps(&self, job_id: &JobId) -> Result<Vec<JobStep>, DomainError> {
        let id = job_id.clone();
        let read = self.database.run(move |connection| {
            let mut select = connection.prepare_cached(
                "SELECT * FROM job_steps WHERE job_id = ?1 AND status <> 'started' ORDER BY seq",
            )?;
            select.query_map([id.as_str()], step_from_row)?.collect()
        });
        read.await.map_err(unusable)
    }

    /// Log lines of a job, oldest first.
    pub async fn logs(&self, job_id: &JobId) -> Result<Vec<JobLogEntry>, DomainError> {
        let id = job_id.clone();
        let read = self.database.run(move |connection| {
            let mut select = connection.prepare_cached(
                "SELECT ts, level, message FROM job_logs WHERE job_id = ?1 ORDER BY ts, rowid",
            )?;
            let entries = select.query_map([id.as_str()], |row| {
                Ok(JobLogEntry {
                    ts: row.get("ts")?,
                    level: named(row, "level", LogLevel::from_text)?,
                    message: WireText::from(row.get::<_, String>("message")?),
                })
            })?;
            entries.collect()
        });
        read.await.map_err(unusable)
    }
}

#[async_trait]
impl JobRepository for SqliteJobRepository {
    async fn save(&self, job: &Job) -> Result<(), DomainError> {
        let job = job.clone();
        let save = self
            .database
            .transaction(move |transaction| save_job(transaction, &job));
        save.await.map_err(unusable)
    }

    async fn get(&self, id: &JobId) -> Result<Job, DomainError> {
        let wanted = id.clone();
        let find = self
            .database
            .run(move |connection| find_job(connection, &wanted));
        let found = find.await.map_err(unusable)?;
        found
            .map(|stored| stored.job)
            .ok_or_else(|| not_found("Job not found", id))
    }

    async fn list(&self, filter: JobListFilter) -> Result<Vec<Job>, DomainError> {
        let list = self.database.run(move |connection| {
            let mut conditions = Vec::new();
            let mut values: Vec<String> = Vec::new();
            if let JobOwner::User(id) = &filter.owner {
                conditions.push("owner_id = ?".to_owned());
                values.push(id.to_string());
            }
            if let Some(statuses) = &filter.statuses {
                let places = vec!["?"; statuses.len()].join(", ");
                conditions.push(format!("status IN ({places})"));
                values.extend(statuses.iter().map(ToString::to_string));
            }
            let conditions = match conditions.as_slice() {
                [] => String::new(),
                some => format!("WHERE {}", some.join(" AND ")),
            };
            // Without a limit it is negative, which SQLite takes for none.
            let limit = filter.limit.map_or(-1, |limit| integer(limit as u64));
            let sql = format!(
                "SELECT * FROM jobs {conditions} ORDER BY created_at DESC, id DESC LIMIT {limit}"
            );
            let mut select = connection.prepare(&sql)?;
            let jobs =
                select.query_map(params_from_iter(values), |row| Ok(job_from_row(row)?.job))?;
            jobs.collect()
        });
        list.await.map_err(unusable)
    }

    async fn save_steps(&self, job_id: &JobId, steps: &[JobStep]) -> Result<(), DomainError> {
        let (job_id, steps) = (job_id.clone(), steps.to_vec());
        let save = self.database.transaction(move |transaction| {
            let mut insert = transaction.prepare_cached(
                "INSERT INTO job_steps (job_id, seq, ref, operation_index, source, target, status, bytes,
                   error_code)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT (job_id, ref) DO UPDATE SET seq = excluded.seq, source = excluded.source,
                   target = excluded.target, status = excluded.status, bytes = excluded.bytes,
                   error_code = excluded.error_code,
                   intent_json = CASE excluded.status WHEN 'failed' THEN intent_json ELSE NULL END",
            )?;
            for step in &steps {
                insert.execute(params![
                    job_id.as_str(),
                    integer(step.seq),
                    step.step_ref.as_str(),
                    integer(step.operation_index as u64),
                    step.source.as_ref().map(ToString::to_string),
                    step.target.as_ref().map(ToString::to_string),
                    step.status.as_str(),
                    integer(step.bytes),
                    step.error_code.map(DomainErrorCode::as_str),
                ])?;
            }
            Ok(())
        });
        save.await.map_err(unusable)
    }

    async fn save_intents(
        &self,
        job_id: &JobId,
        steps: &[IntendedStep],
    ) -> Result<(), DomainError> {
        let (job_id, steps) = (job_id.clone(), steps.to_vec());
        let save = self.database.transaction(move |transaction| {
            let mut insert = transaction.prepare_cached(
                "INSERT INTO job_steps (job_id, seq, ref, operation_index, source, target, status, bytes,
                   intent_json)
                 VALUES (?1, 0, ?2, ?3, ?4, ?5, 'started', 0, ?6)
                 ON CONFLICT (job_id, ref) DO UPDATE SET seq = 0, source = excluded.source,
                   target = excluded.target, status = 'started', bytes = 0, error_code = NULL,
                   intent_json = excluded.intent_json",
            )?;
            for step in &steps {
                insert.execute(params![
                    job_id.as_str(),
                    step.step_ref.as_str(),
                    integer(step.operation_index as u64),
                    step.source.to_string(),
                    step.target.to_string(),
                    intent_to_column(step),
                ])?;
            }
            Ok(())
        });
        save.await.map_err(unusable)
    }

    /// Keyset paging over the `job_steps_recorded` index (F-07): `ref > after ORDER BY ref`, one row
    /// more than the page to know whether another follows. The cost of a page does not grow with the
    /// pages before it.
    async fn recorded_steps(
        &self,
        job_id: &JobId,
        page: RecordedStepPageRequest,
    ) -> Result<RecordedStepPage, DomainError> {
        let job_id = job_id.clone();
        let limit = page.limit.max(1);
        let read = self.database.run(move |connection| {
            let mut select = connection.prepare_cached(concat!(
                "SELECT ref, status, target, intent_json FROM job_steps WHERE job_id = ?1 AND ",
                recorded_step!(),
                " AND ref > ?2 ORDER BY ref LIMIT ?3"
            ))?;
            let after = page.after.as_ref().map_or("", |step_ref| step_ref.as_str());
            let more_than_page = integer(limit as u64).saturating_add(1);
            let steps = select.query_map(
                params![job_id.as_str(), after, more_than_page],
                recorded_step_from_row,
            )?;
            steps.collect::<rusqlite::Result<Vec<_>>>()
        });
        let mut steps = read.await.map_err(unusable)?;
        let more = steps.len() > limit;
        steps.truncate(limit);
        Ok(RecordedStepPage { steps, more })
    }

    async fn append_logs(
        &self,
        job_id: &JobId,
        entries: &[JobLogEntry],
    ) -> Result<(), DomainError> {
        let (job_id, entries) = (job_id.clone(), entries.to_vec());
        let append = self.database.transaction(move |transaction| {
            let mut insert = transaction.prepare_cached(
                "INSERT INTO job_logs (job_id, ts, level, message) VALUES (?1, ?2, ?3, ?4)",
            )?;
            for entry in &entries {
                insert.execute(params![
                    job_id.as_str(),
                    entry.ts,
                    entry.level.as_str(),
                    entry.message.to_string_lossy(),
                ])?;
            }
            transaction.execute(
                "DELETE FROM job_logs WHERE job_id = ?1 AND rowid NOT IN
                   (SELECT rowid FROM job_logs WHERE job_id = ?1 ORDER BY ts DESC, rowid DESC LIMIT ?2)",
                params![job_id.as_str(), integer(MAX_LOG_LINES_PER_JOB as u64)],
            )
        });
        append.await.map(drop).map_err(unusable)
    }

    async fn save_report(&self, job_id: &JobId, report: &ReportTable) -> Result<(), DomainError> {
        let (job_id, report) = (job_id.clone(), report.clone());
        let save = self.database.run(move |connection| {
            connection.execute(
                "INSERT INTO job_reports (job_id, report_json) VALUES (?1, ?2)
                 ON CONFLICT (job_id) DO UPDATE SET report_json = excluded.report_json",
                [job_id.as_str(), &report_to_column(&report)],
            )
        });
        save.await.map(drop).map_err(unusable)
    }

    async fn report(&self, job_id: &JobId) -> Result<ReportTable, DomainError> {
        let id = job_id.clone();
        let read = self.database.run(move |connection| {
            let sql = "SELECT report_json FROM job_reports WHERE job_id = ?1";
            let text = connection.query_row(sql, [id.as_str()], |row| row.get::<_, String>(0));
            Ok(text.optional()?.map(|text| report_from_column(&text)))
        });
        let stored = read.await.map_err(unusable)?;
        let stored = stored.ok_or_else(|| not_found("The job has no report", job_id))?;
        stored.map_err(|reason| {
            DomainError::new(DomainErrorCode::IoError, "The job's report cannot be read")
                .with_details([("reason", reason.into())])
        })
    }

    async fn save_left_files(&self, left: &LeftFiles) -> Result<(), DomainError> {
        let left = left.clone();
        let save = self
            .database
            .transaction(move |transaction| save_left_files(transaction, &left));
        save.await.map_err(unusable)
    }

    async fn left_files(&self) -> Result<Vec<LeftFiles>, DomainError> {
        let read = self.database.run(|connection| read_left_files(connection));
        read.await.map_err(unusable)
    }

    async fn forget_left_files(&self, job_ids: &[JobId]) -> Result<(), DomainError> {
        let job_ids = job_ids.to_vec();
        let forget = self
            .database
            .transaction(move |transaction| forget_left_files(transaction, &job_ids));
        forget.await.map_err(unusable)
    }

    async fn delete(&self, id: &JobId) -> Result<(), DomainError> {
        let removed = id.clone();
        let delete = self.database.run(move |connection| {
            connection.execute("DELETE FROM jobs WHERE id = ?1", [removed.as_str()])
        });
        match delete.await.map_err(unusable)? {
            0 => Err(not_found("Job not found", id)),
            _ => Ok(()),
        }
    }

    async fn prune(&self, finished_before: i64) -> Result<usize, DomainError> {
        let prune = self.database.run(move |connection| {
            connection.execute(
                "DELETE FROM jobs WHERE status IN ('succeeded', 'failed', 'cancelled')
                   AND finished_at < ?1",
                [finished_before],
            )
        });
        prune.await.map_err(unusable)
    }
}

fn unusable(error: SqliteError) -> DomainError {
    let message = "The job database could not be used";
    DomainError::new(DomainErrorCode::IoError, message).with_details([("reason", error.0.into())])
}

fn not_found(message: &str, job_id: &JobId) -> DomainError {
    DomainError::new(DomainErrorCode::NotFound, message)
        .with_details([("jobId", job_id.as_str().into())])
}
