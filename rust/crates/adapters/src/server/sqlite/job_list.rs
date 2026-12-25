//! Chooses jobs: reads the rows of a list, prunes the finished ones, and passes over those of a kind or status this build does not know.

use std::iter;

use fdash_application::ports::{
    EndedPageTask, FinishedJobFilter, FinishedJobs, JobListFilter, JobOwner,
};
use fdash_domain::{Job, JobId, JobKind, JobStatus, PlanId, UserId};
use rusqlite::{Connection, Row, params_from_iter};

use super::job_row::{integer, job_from_row, named};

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

/// Whether the result of a task names this: a plan (`planId`) or a report. A result that cannot be read
/// names nothing.
macro_rules! left {
    ($name:literal) => {
        concat!(
            "(CASE WHEN json_valid(result_json) THEN json_extract(result_json, '$.",
            $name,
            "') END)"
        )
    };
}

/// `Job::is_spent` of a quiet job.
const IS_SPENT: &str = concat!(
    "(status IN ('succeeded', 'cancelled') AND ",
    left!("planId"),
    " IS NULL AND ",
    left!("report"),
    " IS NULL)"
);

/// The statement of [`list_finished_jobs`]: the values are the owner, then the statuses. The index of the
/// tasks of pages is named, because SQLite would take the one of the statuses, which holds every job.
fn finished_jobs_sql(filter: &FinishedJobFilter) -> String {
    let (source, part, order) = match filter.part {
        FinishedJobs::Own => ("jobs", "quiet = 0".to_owned(), "created_at"),
        FinishedJobs::PageTasks => (
            "jobs INDEXED BY jobs_quiet",
            format!("quiet = 1 AND NOT {IS_SPENT}"),
            "finished_at",
        ),
        FinishedJobs::SpentPageTasks => (
            "jobs INDEXED BY jobs_quiet",
            format!("quiet = 1 AND {IS_SPENT}"),
            "finished_at",
        ),
    };
    let places = vec!["?"; filter.statuses.len()].join(", ");
    let limit = integer(filter.limit as u64);
    format!(
        "SELECT * FROM {source} WHERE owner_id = ? AND status IN ({places}) AND {part}
         ORDER BY {order} DESC, id DESC LIMIT {limit}"
    )
}

/// One part of the finished jobs of a user.
pub(super) fn list_finished_jobs(
    connection: &Connection,
    filter: &FinishedJobFilter,
) -> rusqlite::Result<Vec<Result<Job, UnknownJob>>> {
    // SQLite refuses a named index where no row can match.
    if filter.statuses.is_empty() {
        return Ok(Vec::new());
    }
    let mut select = connection.prepare(&finished_jobs_sql(filter))?;
    let statuses = filter.statuses.iter().map(|status| status.as_str());
    let values = iter::once(filter.owner.as_str()).chain(statuses);
    let rows = select.query_map(params_from_iter(values), listed_job)?;
    rows.collect()
}

const ENDED_PAGE_TASKS: &str = concat!(
    "SELECT id, owner_id, ",
    left!("planId"),
    " AS plan_id FROM jobs INDEXED BY jobs_quiet WHERE quiet = 1 AND finished_at < ?1 AND kind = 'pluginTask'
       AND status IN ('succeeded', 'cancelled') AND ",
    left!("report"),
    " IS NULL"
);

/// The tasks of pages that ended well before `finished_before` without a report.
pub(super) fn ended_page_tasks(
    connection: &Connection,
    finished_before: i64,
) -> rusqlite::Result<Vec<EndedPageTask>> {
    let mut select = connection.prepare_cached(ENDED_PAGE_TASKS)?;
    let rows = select.query_map([finished_before], |row| {
        let plan_id: Option<String> = row.get("plan_id")?;
        Ok(EndedPageTask {
            id: named(row, "id", |id| JobId::parse(id).ok())?,
            owner_id: named(row, "owner_id", |id| UserId::parse(id).ok())?,
            plan_id: plan_id.and_then(|id| PlanId::parse(&id).ok()),
        })
    })?;
    rows.collect()
}

/// Deletes the jobs that finished before `finished_before`; returns how many.
pub(super) fn prune_jobs(connection: &Connection, finished_before: i64) -> rusqlite::Result<usize> {
    let kinds = known_kinds();
    let sql = format!(
        "DELETE FROM jobs WHERE status IN ('succeeded', 'failed', 'cancelled')
           AND kind IN ({kinds}) AND finished_at < ?1"
    );
    connection.execute(&sql, [finished_before])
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

#[cfg(test)]
mod tests {
    use fdash_application::ports::{FinishedJobFilter, FinishedJobs};
    use fdash_domain::{JobStatus, UserId};
    use rusqlite::{Connection, params_from_iter};

    use super::{ENDED_PAGE_TASKS, finished_jobs_sql};
    use crate::server::sqlite::migrations::migrate;

    /// How SQLite answers the statement, with as many values as it asks for.
    fn plan_of(sql: &str) -> String {
        let mut connection = Connection::open_in_memory().unwrap();
        migrate(&mut connection).unwrap();
        let explain = format!("EXPLAIN QUERY PLAN {sql}");
        let mut plan = connection.prepare(&explain).unwrap();
        let values = vec!["1"; plan.parameter_count()];
        let details = plan.query_map(params_from_iter(values), |row| row.get("detail"));
        let details: Vec<String> = details.unwrap().map(Result::unwrap).collect();
        details.join(" ")
    }

    #[test]
    fn the_tasks_of_pages_are_read_through_their_index_only() {
        let list = |part| {
            plan_of(&finished_jobs_sql(&FinishedJobFilter {
                owner: UserId::parse("alice").unwrap(),
                part,
                statuses: vec![JobStatus::Succeeded, JobStatus::Failed],
                limit: 10,
            }))
        };
        let plans = [
            plan_of(ENDED_PAGE_TASKS),
            list(FinishedJobs::PageTasks),
            list(FinishedJobs::SpentPageTasks),
        ];
        for plan in plans {
            assert!(plan.contains("jobs_quiet"), "{plan}");
        }
        let own = list(FinishedJobs::Own);
        assert!(!own.contains("jobs_quiet"), "{own}");
    }
}
