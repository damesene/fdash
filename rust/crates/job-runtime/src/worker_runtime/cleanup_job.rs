//! Runs a cleanup job: removes the temporary files of interrupted jobs.

use fdash_adapters::process::{
    MAX_SEARCHED_ENTRIES, PartialFilePlace, remove_exact_partial_files, remove_partial_files,
};
use fdash_application::ports::BlockingRoots;
use fdash_contracts::{Json, WorkerJobCleanup, WorkerToSupervisorLogLevel};
use fdash_core_api::wire::from_path_dto;
use fdash_domain::{DomainError, DomainErrorCode, JobId};

use super::job_context::JobContext;
use crate::executor::{ExecutionOutcome, ExecutionStatus};

/// Removes the partial files of interrupted jobs (P-8), job by job, and logs how many of each went away
/// (when any did). Stops between jobs when cancelled, and fails at the end when something could not be
/// cleaned up.
pub(super) fn run_cleanup_job(
    job: &WorkerJobCleanup,
    roots: &dyn BlockingRoots,
    context: &JobContext,
) -> ExecutionOutcome {
    let mut complete = true;
    for entry in &job.jobs {
        if context.signal().is_cancelled() {
            return ExecutionOutcome::new(ExecutionStatus::Cancelled);
        }
        let Ok(job_id) = JobId::parse(&entry.job_id) else {
            complete = false;
            continue;
        };
        let places = entry.places.iter().filter_map(|place| {
            let dir = from_path_dto(&place.dir).ok()?;
            let deep = place.deep;
            Some(PartialFilePlace { dir, deep })
        });
        let files = entry
            .files
            .iter()
            .filter_map(|file| from_path_dto(file).ok());
        let max_entries = (!entry.unbounded).then_some(MAX_SEARCHED_ENTRIES);
        let found = remove_partial_files(roots, &job_id, &places.collect::<Vec<_>>(), max_entries);
        let exact = remove_exact_partial_files(roots, &job_id, &files.collect::<Vec<_>>());
        let removed = found.removed + exact.removed;
        if removed > 0 {
            let removed = u32::try_from(removed).unwrap_or(u32::MAX);
            let fields = [
                ("interruptedJobId", Json::from(job_id.as_str())),
                ("removed", removed.into()),
            ];
            context.outbox().log(
                WorkerToSupervisorLogLevel::Info,
                "Removed partial files of an interrupted job",
                Some(fields.into_iter().collect()),
            );
        }
        complete &= found.complete && exact.complete;
    }
    if complete {
        return ExecutionOutcome::new(ExecutionStatus::Succeeded);
    }
    let message = "Some folders could not be cleaned up";
    ExecutionOutcome::failed(DomainError::new(DomainErrorCode::IoError, message))
}
