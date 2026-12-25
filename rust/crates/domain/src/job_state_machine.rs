//! Which status of a job may follow which, and what a change of status sets.

use crate::errors::{DomainError, DomainErrorCode};
use crate::job::{Job, JobProgress, JobStatus};

impl JobStatus {
    /// The statuses that may follow. The domain owns this state machine and rejects everything else.
    ///
    /// `Draft` to `Queued` is Start or a paste of a job waiting for Start: the waiting job itself
    /// becomes the job, with its id, for every kind (copy, cut, plan template; `consume_draft`).
    pub const fn next(self) -> &'static [Self] {
        match self {
            Self::Draft | Self::Interrupted => &[Self::Queued, Self::Cancelled],
            Self::Queued => &[Self::Running, Self::Cancelled],
            Self::Running => &[
                Self::WaitingInput,
                Self::Cancelling,
                Self::Succeeded,
                Self::Failed,
                Self::Interrupted,
            ],
            Self::WaitingInput => &[Self::Running, Self::Cancelling, Self::Interrupted],
            Self::Cancelling => &[Self::Cancelled, Self::Failed, Self::Interrupted],
            Self::Succeeded | Self::Failed | Self::Cancelled => &[],
        }
    }

    pub fn can_become(self, to: Self) -> bool {
        self.next().contains(&to)
    }

    /// Finished for good: no transition leaves this status.
    pub const fn is_terminal(self) -> bool {
        self.next().is_empty()
    }

    /// A worker process is (or should be) running for the job.
    pub const fn is_active(self) -> bool {
        matches!(self, Self::Running | Self::WaitingInput | Self::Cancelling)
    }
}

/// Moves a job to `to` at the time `now` (milliseconds since the Unix epoch), maintaining the
/// timestamps and the attempt counter: `started_at` is set on the first `Running`, `finished_at` on a
/// terminal status, and resuming an interrupted job (`Interrupted` to `Queued`) increments `attempt`.
/// `error` is required when moving to `Failed` and ignored otherwise.
pub fn transition_job(
    job: &Job,
    to: JobStatus,
    now: i64,
    error: Option<DomainError>,
) -> Result<Job, DomainError> {
    let from = job.status;
    if !from.can_become(to) {
        let message = format!("A job cannot go from '{from}' to '{to}'");
        return Err(invalid_transition(message).with_details([
            ("jobId", job.id.as_str().into()),
            ("from", from.as_str().into()),
            ("to", to.as_str().into()),
        ]));
    }
    let resumed = from == JobStatus::Interrupted && to == JobStatus::Queued;
    let job_id = || [("jobId", job.id.as_str().into())];
    if let Some(reason) = job.not_resumable.as_ref().filter(|_| resumed) {
        let message = format!("This job cannot be resumed: {reason}");
        return Err(invalid_transition(message).with_details(job_id()));
    }
    let failed = to == JobStatus::Failed;
    if failed && error.is_none() {
        return Err(DomainError::validation("A failed job needs an error").with_details(job_id()));
    }
    let mut next = Job {
        status: to,
        progress: JobProgress {
            // Waiting for a worker to start (R-B1) ends with any status change.
            waiting: false,
            ..job.progress.clone()
        },
        ..job.clone()
    };
    if to == JobStatus::Running {
        next.started_at.get_or_insert(now);
    }
    if to.is_terminal() {
        next.finished_at = Some(now);
    }
    if resumed {
        next.attempt += 1;
    }
    if failed {
        next.error = error;
    }
    Ok(next)
}

fn invalid_transition(message: String) -> DomainError {
    DomainError::new(DomainErrorCode::InvalidTransition, message)
}
