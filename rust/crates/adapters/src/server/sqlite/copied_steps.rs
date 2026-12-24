//! Counterpart of `packages/adapters-node/src/persistence/sqlite/copied-steps.ts`.

use fdash_domain::JobId;
use rusqlite::{Connection, OptionalExtension as _, params};

use super::migrations::recorded_step;

/// Steps given to a retry in one transaction.
pub const STEPS_PER_COPY: usize = 5000;

/// Gives job `to` the next recorded steps of `from` after the ref `after`, a failed one as begun.
/// Answers the last ref of the part, `None` when it was the last part.
pub(super) fn copy_steps_part(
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
           (job_id, seq, ref, operation_index, source, target, status, bytes, intent_json)
         SELECT ?4, seq, ref, operation_index, source, target,
           CASE status WHEN 'failed' THEN 'started' ELSE status END, bytes, intent_json
         FROM job_steps WHERE job_id = ?1 AND ",
        recorded_step!(),
        " AND ref > ?2 AND (?3 IS NULL OR ref <= ?3)"
    ))?;
    copy.execute(params![from.as_str(), after, end, to.as_str()])?;
    Ok(end)
}
