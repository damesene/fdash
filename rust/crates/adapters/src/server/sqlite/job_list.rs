//! Reads the rows of a list of jobs and passes over those of a kind or status this build does not know.

use fdash_application::ports::{JobListFilter, JobOwner};
use fdash_domain::{Job, JobKind, JobStatus};
use rusqlite::{Connection, Row, params_from_iter};

use super::job_row::{integer, job_from_row};

/// A row that names a kind, a status or an id this build does not know, as a newer one may have stored.
/// It is left out of every list and never changed.
pub(super) struct UnknownJob {
    pub(super) id: String,
    pub(super) reason: String,
}

/// The job of a row, for a list that must not end at a row it cannot read.
pub(super) fn listed_job(row: &Row<'_>) -> rusqlite::Result<Result<Job, UnknownJob>> {
    match job_from_row(row) {
        Ok(stored) => Ok(Ok(stored.job)),
        Err(rusqlite::Error::FromSqlConversionFailure(_, _, problem)) => Ok(Err(UnknownJob {
            id: row.get("id")?,
            reason: problem.to_string(),
        })),
        Err(error) => Err(error),
    }
}

/// The kinds of jobs this build knows, as the values of an `IN`.
pub(super) fn known_kinds() -> String {
    values(JobKind::ALL.iter().map(|kind| kind.as_str()))
}

/// [`known_kinds`] of the statuses.
pub(super) fn known_statuses() -> String {
    values(JobStatus::ALL.iter().map(|status| status.as_str()))
}

fn values(names: impl Iterator<Item = &'static str>) -> String {
    let quoted: Vec<_> = names.map(|name| format!("'{name}'")).collect();
    quoted.join(", ")
}

/// The chosen jobs, newest first.
pub(super) fn list_jobs(
    connection: &Connection,
    filter: &JobListFilter,
) -> rusqlite::Result<Vec<Result<Job, UnknownJob>>> {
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
    let sql =
        format!("SELECT * FROM jobs {conditions} ORDER BY created_at DESC, id DESC LIMIT {limit}");
    let mut select = connection.prepare(&sql)?;
    let rows = select.query_map(params_from_iter(values), listed_job)?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
}
