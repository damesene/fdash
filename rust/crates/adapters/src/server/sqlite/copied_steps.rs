//! Gives a retry what the failed job recorded: its steps, part by part, and its folders.

use fdash_domain::JobId;
use rusqlite::{Connection, OptionalExtension as _, params};

use super::database::{SqliteDatabase, SqliteError};
use super::job_row::integer;
use super::migrations::recorded_step;

/// Steps given to a retry in one transaction.
pub const STEPS_PER_COPY: usize = 5000;

/// Each part is one transaction of a few dozen milliseconds; other requests run between them.
pub(super) async fn copy_recorded(
    database: &SqliteDatabase,
    from: &JobId,
    to: &JobId,
) -> Result<(), SqliteError> {
    let mut after = Some(String::new());
    while let Some(start) = after {
        let (from, to) = (from.clone(), to.clone());
        let copy = database
            .transaction(move |transaction| copy_steps_part(transaction, &from, &to, &start));
        after = copy.await?;
    }
    let mut copied = 0;
    loop {
        let (from, to) = (from.clone(), to.clone());
        let copy = database
            .transaction(move |transaction| copy_folders_part(transaction, &from, &to, copied));
        let part = copy.await?;
        copied += part;
        if part < STEPS_PER_COPY {
            return Ok(());
        }
    }
}

/// Gives job `to` the next recorded steps of `from` after the ref `after`, a failed one as begun.
/// Answers the last ref of the part, `None` when it was the last part.
fn copy_steps_part(
    connection: &Connection,
    from: &JobId,
    to: &JobId,
    after: &str,
) -> rusqlite::Result<Option<String>> {
    let mut find_end = connection.prepare_cached(concat!(
        "SELECT ref FROM job_steps WHERE job_id = ?1 AND ",
        recorded_step!(),
        " AND ref > ?2 ORDER BY ref LIMIT 1 OFFSET ?3"
    ))?;
    let last_of_part = i64::try_from(STEPS_PER_COPY - 1).unwrap_or(i64::MAX);
    let end: Option<String> = find_end
        .query_row(params![from.as_str(), after, last_of_part], |row| {
            row.get(0)
        })
        .optional()?;
    let mut copy = connection.prepare_cached(concat!(
        "INSERT INTO job_steps
           (job_id, seq, ref, operation_index, source, target, status, bytes, intent_json,
            ending, made_json)
         SELECT ?4, seq, ref, operation_index, source, target,
           CASE status WHEN 'failed' THEN 'started' ELSE status END, bytes, intent_json,
           ending, made_json
         FROM job_steps WHERE job_id = ?1 AND ",
        recorded_step!(),
        " AND ref > ?2 AND (?3 IS NULL OR ref <= ?3)"
    ))?;
    copy.execute(params![from.as_str(), after, end, to.as_str()])?;
    Ok(end)
}

/// Gives job `to` at most [`STEPS_PER_COPY`] of the folders of `from`, after the first `skipped` ones. Answers how
/// many.
fn copy_folders_part(
    connection: &Connection,
    from: &JobId,
    to: &JobId,
    skipped: usize,
) -> rusqlite::Result<usize> {
    let mut copy = connection.prepare_cached(
        "INSERT INTO job_folders (job_id, operation_index, path, made_json)
         SELECT ?2, operation_index, path, made_json FROM job_folders WHERE job_id = ?1
         ORDER BY operation_index, path LIMIT ?3 OFFSET ?4",
    )?;
    copy.execute(params![
        from.as_str(),
        to.as_str(),
        integer(STEPS_PER_COPY as u64),
        integer(skipped as u64)
    ])
}
