//! Counterpart of `packages/adapters-node/src/persistence/sqlite/step-sql.ts`.

use fdash_domain::{DomainErrorCode, IntendedStep, JobId, JobStep};
use rusqlite::{Connection, params};

use super::job_row::integer;
use super::step_intent_codec::intent_to_column;

/// Saves steps that ended. A failed one keeps what it was about to do, so a retry can prove what it
/// did; so does a done one without a source item, whose result can be compared with nothing else.
pub(super) fn save_steps(
    connection: &Connection,
    job_id: &JobId,
    steps: &[JobStep],
) -> rusqlite::Result<()> {
    let mut insert = connection.prepare_cached(
        "INSERT INTO job_steps (job_id, seq, ref, operation_index, source, target, status, bytes,
           error_code)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT (job_id, ref) DO UPDATE SET seq = excluded.seq, source = excluded.source,
           target = excluded.target, status = excluded.status, bytes = excluded.bytes,
           error_code = excluded.error_code,
           intent_json = CASE WHEN excluded.status = 'failed'
             OR (excluded.status = 'done' AND excluded.source IS NULL) THEN intent_json ELSE NULL END",
    )?;
    for step in steps {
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
}

/// Saves steps about to begin; each replaces what was recorded of the step before.
pub(super) fn save_intents(
    connection: &Connection,
    job_id: &JobId,
    steps: &[IntendedStep],
) -> rusqlite::Result<()> {
    let mut insert = connection.prepare_cached(
        "INSERT INTO job_steps (job_id, seq, ref, operation_index, source, target, status, bytes,
           intent_json)
         VALUES (?1, 0, ?2, ?3, ?4, ?5, 'started', 0, ?6)
         ON CONFLICT (job_id, ref) DO UPDATE SET seq = 0, source = excluded.source,
           target = excluded.target, status = 'started', bytes = 0, error_code = NULL,
           intent_json = excluded.intent_json",
    )?;
    for step in steps {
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
}
