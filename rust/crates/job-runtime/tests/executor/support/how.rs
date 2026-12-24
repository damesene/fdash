//! No counterpart: what the tests of a job that goes on after its worker ended have in common.

use fdash_domain::JobResult;
use fdash_job_runtime::executor::{ExecutionOutcome, ExecutionStatus};

use super::killable_job::{KillableJob, Retry};

/// Who lets a job go on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum How {
    /// The server, with the same job.
    Resume,
    /// The user, with a new job for the rest.
    Retry,
}

impl How {
    pub(crate) const ALL: [Self; 2] = [Self::Resume, Self::Retry];

    /// Makes the next run of `job` the continued one; false when nothing can go on.
    pub(crate) fn prepare(self, job: &mut KillableJob) -> bool {
        self == Self::Resume || job.retry() == Retry::Started
    }

    /// Runs the rest of `job` to its end.
    pub(crate) fn go_on(self, job: &mut KillableJob) -> ExecutionOutcome {
        assert!(self.prepare(job));
        job.run(None).expect("not killed")
    }
}

/// The outcome of a job that succeeded and has that much to say.
pub(crate) fn succeeded(items_skipped: u64, warnings: &[&str]) -> ExecutionOutcome {
    let warnings: Vec<_> = warnings.iter().map(|&text| text.into()).collect();
    ExecutionOutcome {
        status: ExecutionStatus::Succeeded,
        result: JobResult {
            items_skipped: (items_skipped > 0).then_some(items_skipped),
            warnings: (!warnings.is_empty()).then_some(warnings),
            ..JobResult::default()
        },
    }
}

/// The warning about a source that a later step would have taken.
pub(crate) fn kept(path: &str) -> String {
    format!(
        "Kept, because an earlier step left it or an item in it alone, or its copy was changed or \
         removed: {path}"
    )
}

/// The warning about the item at `path` that may not be the one that went to `target`.
pub(crate) fn left_alone(path: &str, target: &str) -> String {
    format!(
        "Left alone, because it may not be the item the job began to move to {target} (compare the two, and move it again if it is still needed): {path}"
    )
}
