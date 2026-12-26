//! The log lines of a job.

use fdash_application::ports::{JobLogEntry, LogLevel};
use fdash_domain::JobId;
use fdash_json::WireText;
use rusqlite::{Connection, params};

use super::job_row::{integer, named};

/// Log lines kept per job; older lines are dropped.
pub const MAX_LOG_LINES_PER_JOB: usize = 1000;

/// Oldest first.
pub(super) fn read_logs(
    connection: &Connection,
    job_id: &JobId,
) -> rusqlite::Result<Vec<JobLogEntry>> {
    let mut select = connection.prepare_cached(
        "SELECT ts, level, message FROM job_logs WHERE job_id = ?1 ORDER BY ts, rowid",
    )?;
    let entries = select.query_map([job_id.as_str()], |row| {
        Ok(JobLogEntry {
            ts: row.get("ts")?,
            level: named(row, "level", LogLevel::from_text)?,
            message: WireText::from(row.get::<_, String>("message")?),
        })
    })?;
    entries.collect()
}

pub(super) fn append_logs(
    connection: &Connection,
    job_id: &JobId,
    entries: &[JobLogEntry],
) -> rusqlite::Result<()> {
    let mut insert = connection.prepare_cached(
        "INSERT INTO job_logs (job_id, ts, level, message) VALUES (?1, ?2, ?3, ?4)",
    )?;
    for entry in entries {
        insert.execute(params![
            job_id.as_str(),
            entry.ts,
            entry.level.as_str(),
            entry.message.to_string_lossy(),
        ])?;
    }
    connection.execute(
        "DELETE FROM job_logs WHERE job_id = ?1 AND rowid NOT IN
           (SELECT rowid FROM job_logs WHERE job_id = ?1 ORDER BY ts DESC, rowid DESC LIMIT ?2)",
        params![job_id.as_str(), integer(MAX_LOG_LINES_PER_JOB as u64)],
    )?;
    Ok(())
}
