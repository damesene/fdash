//! How jobs map to and from the rows of `jobs` (ADR-0018).

use std::sync::Arc;

use fdash_domain::{Job, JobId, JobKind, JobStatus, UserId};
use rusqlite::types::Type;
use rusqlite::{Connection, OptionalExtension as _, Row, named_params};

use super::draft_codec::{draft_from_column, draft_to_column};
use super::job_codec::{
    error_from_column, error_to_column, progress_from_column, progress_to_column,
    result_from_column, result_to_column, task_from_column, task_to_column,
};
use super::label_codec::{label_from_columns, label_to_columns};
use super::plan_codec::{PlanOfJob, plan_from_column, plan_to_column};

/// Version of the step ref text (`<operationIndex>:<segment>/<segment>`, canonical segment text) that
/// jobs record their steps in (G39). Stored with each job; a job written with another version cannot
/// be resumed, because its recorded steps would not match.
const STEP_REF_FORMAT: i64 = 1;

/// A decoded row.
pub(super) struct StoredJob {
    pub(super) job: Job,
    /// The text of columns that this build cannot read: a save must keep it.
    unreadable: UnreadableColumns,
    /// Why the job cannot be resumed as far as the row itself tells, when it stores no reason.
    derived_reason: Option<String>,
}

#[derive(Default)]
struct UnreadableColumns {
    plan: Option<String>,
    draft: Option<String>,
    task: Option<String>,
}

/// Decodes a row. A plan, draft or task that cannot be read makes the job not resumable; what only
/// describes the job is replaced.
pub(super) fn job_from_row(row: &Row<'_>) -> rusqlite::Result<StoredJob> {
    let mut problems = Vec::new();
    let mut unreadable = UnreadableColumns::default();
    let plan = decoded(
        row,
        "plan_json",
        plan_from_column,
        &mut unreadable.plan,
        &mut problems,
    )?;
    let (plan, of_plan) = plan.unzip();
    let PlanOfJob { disks, choices } = of_plan.unwrap_or_default();
    let draft = decoded(
        row,
        "draft_json",
        draft_from_column,
        &mut unreadable.draft,
        &mut problems,
    )?;
    let task = decoded(
        row,
        "task_json",
        task_from_column,
        &mut unreadable.task,
        &mut problems,
    )?;
    let step_ref_format: i64 = row.get("step_ref_format")?;
    if step_ref_format != STEP_REF_FORMAT {
        problems.push(format!(
            "its steps were recorded in format {step_ref_format}, this build reads {STEP_REF_FORMAT}"
        ));
    }
    let explicit_reason: Option<String> = row.get("not_resumable")?;
    let derived_reason =
        Some(problems.join("; ")).filter(|reason| !reason.is_empty() && explicit_reason.is_none());
    let text = |column| row.get::<_, Option<String>>(column);
    let retried_as = text("retried_as")?.map(|id| JobId::parse(&id));
    let undoes = text("undoes")?.map(|id| JobId::parse(&id));
    let job = Job {
        id: named(row, "id", |id| JobId::parse(id).ok())?,
        kind: named(row, "kind", JobKind::from_text)?,
        status: named(row, "status", JobStatus::from_text)?,
        owner_id: named(row, "owner_id", |id| UserId::parse(id).ok())?,
        label: label_from_columns(row.get("label")?, text("label_json")?.as_deref()),
        plan: plan.map(Arc::new),
        choices,
        disks,
        draft: draft.map(Arc::new),
        task: task.map(Arc::new),
        progress: progress_from_column(&row.get::<_, String>("progress_json")?),
        result: text("result_json")?.and_then(|result| result_from_column(&result)),
        error: text("error_json")?.map(|error| error_from_column(&error)),
        created_at: row.get("created_at")?,
        started_at: row.get("started_at")?,
        finished_at: row.get("finished_at")?,
        attempt: natural(row, "attempt")?,
        not_resumable: explicit_reason.or_else(|| derived_reason.clone()),
        retried_as: retried_as.and_then(Result::ok),
        undoes: undoes.and_then(Result::ok),
        keeps_marks: row.get("marked")?,
    };
    Ok(StoredJob {
        job,
        unreadable,
        derived_reason,
    })
}

/// The value of a column with a versioned format. One that cannot be read is a problem, and its text is
/// kept.
fn decoded<T>(
    row: &Row<'_>,
    column: &str,
    decode: fn(&str) -> Result<T, String>,
    unreadable: &mut Option<String>,
    problems: &mut Vec<String>,
) -> rusqlite::Result<Option<T>> {
    let Some(text) = row.get::<_, Option<String>>(column)? else {
        return Ok(None);
    };
    match decode(&text) {
        Ok(value) => Ok(Some(value)),
        Err(problem) => {
            problems.push(problem);
            *unreadable = Some(text);
            Ok(None)
        }
    }
}

/// A text column that holds a known name or id.
pub(super) fn named<T>(
    row: &Row<'_>,
    column: &str,
    parse: impl FnOnce(&str) -> Option<T>,
) -> rusqlite::Result<T> {
    let text: String = row.get(column)?;
    parse(&text).ok_or_else(|| {
        let index = row.as_ref().column_index(column).unwrap_or_default();
        let problem = format!("unknown {column} '{text}'");
        rusqlite::Error::FromSqlConversionFailure(index, Type::Text, problem.into())
    })
}

/// A number from 0.
pub(super) fn natural(row: &Row<'_>, column: &str) -> rusqlite::Result<u64> {
    let number: i64 = row.get(column)?;
    Ok(u64::try_from(number).unwrap_or(0))
}

/// The largest number SQLite holds stands for a larger one.
pub(super) fn integer(number: u64) -> i64 {
    i64::try_from(number).unwrap_or(i64::MAX)
}

/// Inserts or replaces a job. One read with an unreadable plan, draft or task column (C-10) has no
/// value for it: the stored text is kept, and the reason derived from it is not stored, so a later
/// build that can read the column can still resume the job.
pub(super) fn save_job(connection: &Connection, job: &Job) -> rusqlite::Result<()> {
    let stored = match job.not_resumable {
        None => None,
        Some(_) => find_job(connection, &job.id)?,
    };
    let (kept, derived_reason) =
        stored.map_or_default(|stored| (stored.unreadable, stored.derived_reason));
    let reason = job.not_resumable.as_ref();
    let not_resumable = reason.filter(|reason| derived_reason.as_ref() != Some(*reason));
    let (label, label_json) = label_to_columns(&job.label);
    let plan = job.plan.as_deref();
    let plan = plan.map(|plan| plan_to_column(plan, &job.disks, &job.choices));
    let mut save = connection.prepare_cached(
        "INSERT INTO jobs (id, kind, status, owner_id, label, plan_json, draft_json, task_json,
           progress_json, error_json, result_json, attempt, created_at, started_at, finished_at,
           step_ref_format, not_resumable, retried_as, label_json, quiet, undoes, marked)
         VALUES (:id, :kind, :status, :owner_id, :label, :plan, :draft, :task, :progress, :error,
           :result, :attempt, :created_at, :started_at, :finished_at, :step_ref_format,
           :not_resumable, :retried_as, :label_json, coalesce(:quiet, 0), :undoes,
           :marked)
         ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, status = excluded.status,
           owner_id = excluded.owner_id, label = excluded.label, plan_json = excluded.plan_json,
           draft_json = excluded.draft_json, task_json = excluded.task_json,
           progress_json = excluded.progress_json, error_json = excluded.error_json,
           result_json = excluded.result_json, attempt = excluded.attempt,
           created_at = excluded.created_at, started_at = excluded.started_at,
           finished_at = excluded.finished_at, not_resumable = excluded.not_resumable,
           retried_as = excluded.retried_as, label_json = excluded.label_json,
           quiet = coalesce(:quiet, quiet), undoes = excluded.undoes, marked = excluded.marked",
    )?;
    save.execute(named_params! {
        ":id": job.id.as_str(),
        ":kind": job.kind.as_str(),
        ":status": job.status.as_str(),
        ":owner_id": job.owner_id.as_str(),
        ":label": label,
        ":plan": plan.or(kept.plan),
        ":draft": job.draft.as_deref().map(draft_to_column).or(kept.draft),
        ":task": job.task.as_deref().map(task_to_column).or(kept.task),
        ":progress": progress_to_column(&job.progress),
        ":error": job.error.as_ref().map(error_to_column),
        ":result": job.result.as_ref().map(result_to_column),
        ":attempt": integer(job.attempt),
        ":created_at": job.created_at,
        ":started_at": job.started_at,
        ":finished_at": job.finished_at,
        ":step_ref_format": STEP_REF_FORMAT,
        ":not_resumable": not_resumable,
        ":retried_as": job.retried_as.as_ref().map(JobId::as_str),
        ":label_json": label_json,
        ":undoes": job.undoes.as_ref().map(JobId::as_str),
        ":marked": job.keeps_marks,
        // Unknown for a task that cannot be read, which stays what it was.
        ":quiet": job.task.as_deref().map(|task| task.is_quiet),
    })?;
    Ok(())
}

pub(super) fn find_job(connection: &Connection, id: &JobId) -> rusqlite::Result<Option<StoredJob>> {
    let mut find = connection.prepare_cached("SELECT * FROM jobs WHERE id = ?1")?;
    find.query_row([id.as_str()], job_from_row).optional()
}
