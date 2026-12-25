//! The parts of the finished jobs in memory (ADR-0045).

use std::cmp::Reverse;

use fdash_domain::{Job, JobStatus};

use crate::ports::{EndedPageTask, FinishedJobFilter, FinishedJobs};

fn is_quiet(job: &Job) -> bool {
    job.task.as_ref().is_some_and(|task| task.is_quiet)
}

fn part_of(job: &Job) -> FinishedJobs {
    match (is_quiet(job), job.is_spent()) {
        (false, _) => FinishedJobs::Own,
        (true, false) => FinishedJobs::PageTasks,
        (true, true) => FinishedJobs::SpentPageTasks,
    }
}

pub(super) fn list_finished(mut jobs: Vec<Job>, filter: &FinishedJobFilter) -> Vec<Job> {
    jobs.retain(|job| {
        job.owner_id == filter.owner
            && filter.statuses.contains(&job.status)
            && part_of(job) == filter.part
    });
    jobs.sort_by_key(|job| {
        let at = match filter.part {
            FinishedJobs::Own => Some(job.created_at),
            FinishedJobs::PageTasks | FinishedJobs::SpentPageTasks => job.finished_at,
        };
        Reverse((at, job.id.as_str().to_owned()))
    });
    jobs.truncate(filter.limit);
    jobs
}

pub(super) fn ended_page_tasks(jobs: Vec<Job>, finished_before: i64) -> Vec<EndedPageTask> {
    let ended = jobs.into_iter().filter(|job| {
        let ended_well = matches!(job.status, JobStatus::Succeeded | JobStatus::Cancelled);
        let result = job.result.as_ref();
        is_quiet(job)
            && ended_well
            && job.finished_at.is_some_and(|at| at < finished_before)
            && result.is_none_or(|result| result.report.is_none())
    });
    let ended = ended.map(|job| EndedPageTask {
        id: job.id,
        owner_id: job.owner_id,
        plan_id: job.result.and_then(|result| result.plan_id),
    });
    ended.collect()
}
