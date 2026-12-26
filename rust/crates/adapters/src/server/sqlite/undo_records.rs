//! Reads what a job keeps for a later undo (ADR-0055).

use fdash_domain::{JobFolder, JobId, JobStep, StepIntent};
use rusqlite::Connection;

use super::step_row::{ended_step_from_row, folder_from_row};

pub(super) fn read_ended_steps(
    connection: &Connection,
    job_id: &JobId,
) -> rusqlite::Result<Vec<(JobStep, Option<StepIntent>)>> {
    let mut select = connection.prepare_cached(
        "SELECT * FROM job_steps WHERE job_id = ?1 AND status <> 'started' ORDER BY seq",
    )?;
    select
        .query_map([job_id.as_str()], ended_step_from_row)?
        .collect()
}

pub(super) fn read_folders(
    connection: &Connection,
    job_id: &JobId,
) -> rusqlite::Result<Vec<JobFolder>> {
    let mut select = connection.prepare_cached(
        "SELECT * FROM job_folders WHERE job_id = ?1 ORDER BY operation_index, path",
    )?;
    let folders = select.query_map([job_id.as_str()], folder_from_row)?;
    folders.filter_map(Result::transpose).collect()
}
