//! Makes new jobs: of a plan, of a plugin's task and of clipboard drafts.

use std::collections::HashSet;
use std::sync::Arc;

use crate::errors::{DomainError, DomainErrorCode, count};
use crate::job::{
    ClipboardMode, Job, JobDraft, JobKind, JobStatus, JobTask, NewJob, TransferDraft,
};
use crate::job_label::{JobLabel, draft_label, plan_label};
use crate::job_state_machine::transition_job;
use crate::path_key::path_key;
use crate::plan::Plan;
use crate::vfs_path::{RootKey, VfsPath};

/// Most sources a clipboard draft holds, after duplicates are dropped. Equal to the contract's
/// `MAX_PLAN_SOURCES`, so a paste never builds a plan larger than `POST /plans/transfer` accepts, and
/// a draft stays small enough for job events.
pub const MAX_DRAFT_SOURCES: usize = 50_000;

/// A queued job executing a plan, labelled with what the plan does ([`plan_label`]) unless `label` is
/// given (a retry keeps the label of the job it retries).
pub fn create_plan_job(new: NewJob, plan: Arc<Plan>, label: Option<JobLabel>) -> Job {
    let label = label.unwrap_or_else(|| plan_label(&plan));
    Job {
        plan: Some(plan),
        ..new.create(JobKind::Plan, JobStatus::Queued, label)
    }
}

/// A new queued plugin task job (brief 8.1): it runs the plugin's task in a sandbox process.
pub fn create_plugin_task_job(new: NewJob, task: JobTask, label: JobLabel) -> Job {
    Job {
        task: Some(Arc::new(task)),
        ..new.create(JobKind::PluginTask, JobStatus::Queued, label)
    }
}

/// A clipboard draft. `is_case_sensitive` tells it of each root, so `A` and `a` count as one item on
/// case-insensitive roots.
pub fn create_draft_job(
    new: NewJob,
    mode: ClipboardMode,
    sources: &[VfsPath],
    is_case_sensitive: impl Fn(&RootKey) -> bool,
) -> Result<Job, DomainError> {
    if sources.is_empty() {
        return Err(DomainError::validation(
            "A clipboard draft needs at least one item",
        ));
    }
    let draft = transfer_draft(mode, sources.iter(), is_case_sensitive)?;
    let label = draft_label(mode, &draft.sources);
    Ok(Job {
        draft: Some(Arc::new(JobDraft::Transfer(draft))),
        ..new.create(JobKind::Plan, JobStatus::Draft, label)
    })
}

/// Adds sources to a draft, ignoring ones already present (with each root's case sensitivity).
pub fn add_to_draft(
    job: &Job,
    sources: &[VfsPath],
    is_case_sensitive: impl Fn(&RootKey) -> bool,
) -> Result<Job, DomainError> {
    let draft = match job.draft.as_deref() {
        Some(JobDraft::Transfer(draft)) if job.status == JobStatus::Draft => draft,
        _ => {
            let message = "Only a clipboard draft accepts more items";
            return Err(
                DomainError::new(DomainErrorCode::InvalidTransition, message)
                    .with_details([("jobId", job.id.as_str().into())]),
            );
        }
    };
    let all = draft.sources.iter().chain(sources);
    let merged = transfer_draft(draft.mode, all, is_case_sensitive)?;
    Ok(Job {
        label: draft_label(merged.mode, &merged.sources),
        draft: Some(Arc::new(JobDraft::Transfer(merged))),
        ..job.clone()
    })
}

/// Start (or a paste) turns the job waiting for it into the queued job that executes `plan`, the
/// same job with the same id, for every kind (owner decision 2026-12-21): a copy or cut draft and a
/// plan template are all used up by their first start; whoever wants another copy copies again. A
/// pasted clipboard draft is labelled by its plan (now with the target); a plan template keeps its
/// label.
pub fn consume_draft(job: &Job, plan: Arc<Plan>, now: i64) -> Result<Job, DomainError> {
    let Some(draft) = &job.draft else {
        return Err(
            DomainError::validation("Only a job waiting for Start can be started")
                .with_details([("jobId", job.id.as_str().into())]),
        );
    };
    let label = match **draft {
        JobDraft::Transfer(_) => plan_label(&plan),
        JobDraft::PlanTemplate(_) => job.label.clone(),
    };
    Ok(Job {
        plan: Some(plan),
        label,
        ..transition_job(job, JobStatus::Queued, now, None)?
    })
}

/// A draft of the paths without repeats, the first of equal ones kept.
fn transfer_draft<'a>(
    mode: ClipboardMode,
    paths: impl Iterator<Item = &'a VfsPath>,
    is_case_sensitive: impl Fn(&RootKey) -> bool,
) -> Result<TransferDraft, DomainError> {
    let mut seen = HashSet::new();
    let sources: Vec<VfsPath> = paths
        .filter(|path| seen.insert(path_key(path, is_case_sensitive(path.root_key()))))
        .cloned()
        .collect();
    if sources.len() > MAX_DRAFT_SOURCES {
        return Err(DomainError::validation(format!(
            "A clipboard draft holds at most {MAX_DRAFT_SOURCES} items"
        ))
        .with_details([
            ("limit", count(MAX_DRAFT_SOURCES)),
            ("count", count(sources.len())),
        ]));
    }
    Ok(TransferDraft { mode, sources })
}
