//! Counterpart of `packages/adapters-node/src/persistence/sqlite/left-files.ts`: the tables of
//! temporary files that ended jobs could not remove yet.

use fdash_application::ports::LeftFiles;
use fdash_domain::{JobId, VfsPath};
use rusqlite::Connection;

use super::job_list::{known_kinds, known_statuses};

pub(super) fn save_left_files(connection: &Connection, left: &LeftFiles) -> rusqlite::Result<()> {
    let mut insert = connection
        .prepare_cached("INSERT OR IGNORE INTO job_left_files (job_id, path) VALUES (?1, ?2)")?;
    for file in &left.files {
        insert.execute([left.job_id.as_str(), &file.to_string()])?;
    }
    Ok(())
}

/// A path or an id that cannot be read is left out: nothing could be removed for it. So are the files of
/// a job this build does not know: only the build that does can tell whether they are still needed.
pub(super) fn read_left_files(connection: &Connection) -> rusqlite::Result<Vec<LeftFiles>> {
    let (kinds, statuses) = (known_kinds(), known_statuses());
    let mut select = connection.prepare_cached(&format!(
        "SELECT job_id, path FROM job_left_files
         WHERE job_id NOT IN
           (SELECT id FROM jobs WHERE kind NOT IN ({kinds}) OR status NOT IN ({statuses}))
         ORDER BY job_id, path"
    ))?;
    let rows = select.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    let mut jobs: Vec<LeftFiles> = Vec::new();
    for row in rows {
        let (job_id, path): (String, String) = row?;
        let (Ok(job_id), Ok(path)) = (JobId::parse(&job_id), VfsPath::parse_text(&path)) else {
            continue;
        };
        match jobs.last_mut().filter(|job| job.job_id == job_id) {
            Some(job) => job.files.push(path),
            None => jobs.push(LeftFiles {
                job_id,
                files: vec![path],
            }),
        }
    }
    Ok(jobs)
}

pub(super) fn forget_left_files(
    connection: &Connection,
    job_ids: &[JobId],
) -> rusqlite::Result<()> {
    let mut remove = connection.prepare_cached("DELETE FROM job_left_files WHERE job_id = ?1")?;
    for id in job_ids {
        remove.execute([id.as_str()])?;
    }
    Ok(())
}

/// Only jobs that are stored: one deleted meanwhile has no plan to search by.
pub(super) fn mark_unsearched(connection: &Connection, job_ids: &[JobId]) -> rusqlite::Result<()> {
    let mut insert = connection.prepare_cached(
        "INSERT OR IGNORE INTO job_unsearched (job_id) SELECT id FROM jobs WHERE id = ?1",
    )?;
    for id in job_ids {
        insert.execute([id.as_str()])?;
    }
    Ok(())
}

/// Without the jobs this build does not know, as in [`read_left_files`]: their marks stay.
pub(super) fn read_unsearched(connection: &Connection) -> rusqlite::Result<Vec<JobId>> {
    let (kinds, statuses) = (known_kinds(), known_statuses());
    let mut select = connection.prepare_cached(&format!(
        "SELECT job_id FROM job_unsearched JOIN jobs ON id = job_id
         WHERE kind IN ({kinds}) AND status IN ({statuses})"
    ))?;
    let ids = select.query_map([], |row| row.get::<_, String>(0))?;
    let ids = ids.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(ids.iter().filter_map(|id| JobId::parse(id).ok()).collect())
}

pub(super) fn clear_unsearched(connection: &Connection, job_ids: &[JobId]) -> rusqlite::Result<()> {
    let mut remove = connection.prepare_cached("DELETE FROM job_unsearched WHERE job_id = ?1")?;
    for id in job_ids {
        remove.execute([id.as_str()])?;
    }
    Ok(())
}
