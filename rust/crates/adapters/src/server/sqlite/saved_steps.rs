//! Writes the steps of a job, begun and ended ones, and the folders it changed.

use fdash_domain::{
    DomainErrorCode, FolderChange, IntendedStep, JobFolder, JobId, JobStep, StepEnding,
};
use rusqlite::{Connection, params};

use super::job_row::integer;
use super::step_intent_codec::{intent_to_column, made_to_column};

/// Saves steps that ended. A failed one keeps what it was about to do, so a retry can prove what it
/// did; so does a done one, by which an undo knows its item again (ADR-0055). A deleted item has no place to know
/// it at.
pub(super) fn save_steps(
    connection: &Connection,
    job_id: &JobId,
    steps: &[JobStep],
) -> rusqlite::Result<()> {
    let mut insert = connection.prepare_cached(
        "INSERT INTO job_steps (job_id, seq, ref, operation_index, source, target, status, bytes,
           error_code, ending, made_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT (job_id, ref) DO UPDATE SET seq = excluded.seq, source = excluded.source,
           target = excluded.target, status = excluded.status, bytes = excluded.bytes,
           error_code = excluded.error_code, ending = excluded.ending, made_json = excluded.made_json,
           intent_json = CASE WHEN excluded.status = 'failed'
             OR (excluded.status = 'done' AND excluded.target IS NOT NULL) THEN intent_json ELSE NULL END",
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
            step.ending.map(StepEnding::as_str),
            step.made.as_ref().map(made_to_column),
        ])?;
    }
    Ok(())
}

pub(super) fn save_folders(
    connection: &Connection,
    job_id: &JobId,
    folders: &[JobFolder],
) -> rusqlite::Result<()> {
    let mut insert = connection.prepare_cached(
        "INSERT OR REPLACE INTO job_folders (job_id, operation_index, path, made_json)
         VALUES (?1, ?2, ?3, ?4)",
    )?;
    for folder in folders {
        let made = match &folder.change {
            FolderChange::Made(mark) => Some(made_to_column(mark)),
            FolderChange::Removed => None,
        };
        insert.execute(params![
            job_id.as_str(),
            integer(folder.operation_index as u64),
            folder.path.to_string(),
            made,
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
           ending = NULL, made_json = NULL,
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
