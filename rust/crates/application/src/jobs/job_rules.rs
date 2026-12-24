//! Counterpart of `packages/application/src/jobs/job-rules.ts`: pure rules of the coordinator, that
//! is lanes, room, roots, transitions and worker outcomes.

use std::collections::HashSet;

use fdash_domain::{
    DomainError, DomainErrorCode, Job, JobId, JobKind, JobStatus, Operation, Plan, RootId,
    transition_job,
};
use fdash_json::{Json, from_integer};

use super::JobCoordinatorLimits;
use crate::ports::{ExitStatus, WorkerExitReason, WorkerResult};
use crate::{JobAnswer, JobQuestion};

/// A plan with at most this many operations, all of them metadata only, takes the fast lane.
pub const FAST_LANE_MAX_OPERATIONS: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Lane {
    Fast,
    Normal,
}

/// Small metadata-only plans take the fast lane (brief 7.2).
fn lane_of(plan: &Plan) -> Lane {
    let is_small = (1..=FAST_LANE_MAX_OPERATIONS).contains(&plan.operations.len());
    let is_metadata = |operation: &Operation| {
        matches!(
            operation,
            Operation::Mkdir { .. } | Operation::Rename { .. } | Operation::WriteFile { .. }
        )
    };
    if is_small && plan.operations.iter().all(is_metadata) {
        Lane::Fast
    } else {
        Lane::Normal
    }
}

/// What a job takes while it runs: a place in its lane and on the configured roots it reads or writes
/// (mounted paths count for their configured root).
#[derive(Debug, Clone)]
pub(super) struct Slot {
    lane: Lane,
    roots: HashSet<RootId>,
}

impl Slot {
    /// Without slots of the fast lane, small plans share the normal lane instead of waiting forever.
    pub(super) fn of(plan: Option<&Plan>, limits: &JobCoordinatorLimits) -> Self {
        let operations = plan.map_or(&[][..], |plan| &plan.operations);
        let mut roots = HashSet::new();
        for operation in operations {
            for path in operation.sources().iter().chain(&*operation.writes()) {
                if !roots.contains(path.root_id()) {
                    roots.insert(path.root_id().clone());
                }
            }
        }
        let lane = match plan {
            Some(plan) if limits.fast_lane_slots > 0 => lane_of(plan),
            _ => Lane::Normal,
        };
        Self { lane, roots }
    }

    /// Whether a job may start next to the `running` ones: the fast lane has its own slots; the normal
    /// lane has a global limit and a limit per root.
    pub(super) fn has_room<'a>(
        &self,
        running: impl Iterator<Item = &'a Self>,
        limits: &JobCoordinatorLimits,
    ) -> bool {
        let in_lane: Vec<_> = running.filter(|slot| slot.lane == self.lane).collect();
        if self.lane == Lane::Fast {
            return in_lane.len() < limits.fast_lane_slots;
        }
        let on_root = |root: &RootId| {
            let taken = in_lane.iter().filter(|slot| slot.roots.contains(root));
            taken.count()
        };
        in_lane.len() < limits.max_concurrent
            && self
                .roots
                .iter()
                .all(|root| on_root(root) < limits.max_concurrent_per_root)
    }
}

/// A transition through the domain state machine. A job waiting for input whose worker ends passes
/// through `Running`, the only status from which it may finish (brief 5.4 table).
pub(super) fn settle(
    job: &Job,
    to: JobStatus,
    now: i64,
    error: Option<DomainError>,
) -> Result<Job, DomainError> {
    let through_running = job.status == JobStatus::WaitingInput
        && !job.status.can_become(to)
        && JobStatus::Running.can_become(to);
    if through_running {
        let running = transition_job(job, JobStatus::Running, now, None)?;
        return transition_job(&running, to, now, error);
    }
    transition_job(job, to, now, error)
}

/// Why a stored queued job cannot run after a restart, or `None` when it can: its stored plan, draft
/// or task was unreadable (`not_resumable`), or the plan or task it needs is missing.
pub(super) fn cannot_run_reason(job: &Job) -> Option<&str> {
    match job.kind {
        _ if job.not_resumable.is_some() => job.not_resumable.as_deref(),
        JobKind::Plan if job.plan.is_none() => Some("it has no plan"),
        JobKind::PluginTask if job.task.is_none() => Some("it has no task"),
        _ => None,
    }
}

/// How a worker ended.
#[derive(Debug, Clone)]
pub(super) struct WorkerExit {
    pub(super) reason: WorkerExitReason,
    pub(super) status: ExitStatus,
}

fn exit_error(exit: &WorkerExit) -> DomainError {
    let (code, message) = match exit.reason {
        WorkerExitReason::Unresponsive => (
            DomainErrorCode::WorkerUnresponsive,
            "The worker stopped responding and was killed",
        ),
        WorkerExitReason::ProtocolError => (
            DomainErrorCode::ProtocolError,
            "The worker sent an invalid message and was killed",
        ),
        WorkerExitReason::KilledAfterCancel
        | WorkerExitReason::Crashed
        | WorkerExitReason::Completed => (
            DomainErrorCode::WorkerCrashed,
            "The worker ended without a result",
        ),
    };
    let (exit_code, signal) = match &exit.status {
        ExitStatus::Code(code) => (Json::Number(from_integer(*code)), Json::Null),
        ExitStatus::Signal(signal) => (Json::Null, signal.as_str().into()),
        ExitStatus::Unknown => (Json::Null, Json::Null),
    };
    DomainError::new(code, message).with_details([("exitCode", exit_code), ("signal", signal)])
}

/// The status a job ends in when its worker exits, from its status (`Cancelling` or not), the result
/// the worker reported (if any) and how the process ended, with the error of a failure.
pub(super) fn outcome_of(
    status: JobStatus,
    result: Option<&WorkerResult>,
    exit: &WorkerExit,
) -> (JobStatus, Option<DomainError>) {
    let is_cancelling = status == JobStatus::Cancelling;
    let failed = |error| (JobStatus::Failed, Some(error));
    match result {
        None if is_cancelling && exit.reason == WorkerExitReason::KilledAfterCancel => {
            (JobStatus::Cancelled, None)
        }
        None => failed(exit_error(exit)),
        // A job that finished before its cancel took effect counts as cancelled (decisions log).
        Some(WorkerResult::Succeeded { .. } | WorkerResult::Cancelled { .. }) if is_cancelling => {
            (JobStatus::Cancelled, None)
        }
        Some(WorkerResult::Succeeded { .. }) => (JobStatus::Succeeded, None),
        Some(WorkerResult::Cancelled { .. }) => failed(DomainError::new(
            DomainErrorCode::Cancelled,
            "The worker stopped without a cancel request",
        )),
        Some(WorkerResult::Failed { error, .. }) => failed(error.clone().unwrap_or_else(|| {
            let message = "The worker reported a failure without a reason";
            DomainError::new(DomainErrorCode::WorkerCrashed, message)
        })),
    }
}

/// Fails when `answer` cannot answer `question` of job `id`.
pub(super) fn check_answer(
    id: &JobId,
    question: &JobQuestion,
    answer: &JobAnswer,
) -> Result<(), DomainError> {
    let message = if question.question_id != answer.question_id {
        "The answer is for another question"
    } else if answer.answer.fits(&question.about) {
        return Ok(());
    } else {
        "The answer does not fit the question"
    };
    let question_id = ("questionId", answer.question_id.as_str().into());
    let code = DomainErrorCode::ValidationError;
    Err(job_error(code, message, id, [question_id]))
}

/// An error about job `id`, with more details.
pub(super) fn job_error<const N: usize>(
    code: DomainErrorCode,
    message: impl Into<String>,
    id: &JobId,
    more: [(&str, Json); N],
) -> DomainError {
    let job_id = ("jobId", id.as_str().into());
    DomainError::new(code, message).with_details([job_id].into_iter().chain(more))
}

/// `INVALID_TRANSITION` for job `id`.
pub(super) fn refused(message: impl Into<String>, id: &JobId) -> DomainError {
    job_error(DomainErrorCode::InvalidTransition, message, id, [])
}

/// `INVALID_TRANSITION` for a job because of the status it is in.
pub(super) fn refused_in_status(message: &str, job: &Job) -> DomainError {
    let status = ("status", job.status.as_str().into());
    let code = DomainErrorCode::InvalidTransition;
    job_error(code, message, &job.id, [status])
}
