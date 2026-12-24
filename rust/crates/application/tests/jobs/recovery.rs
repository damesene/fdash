//! Counterpart of `job-coordinator.test.ts`: a new start, and jobs that run again.

use std::sync::atomic::Ordering;

use fdash_application::RestartJobs as _;
use fdash_application::ports::{
    JobRepository, JobScheduler, LeftFiles, RecordedStepPageRequest, WorkerEvent, WorkerExitReason,
};
use fdash_application::testing::{FakeSearch, Recording, test_path};
use fdash_domain::{DomainErrorCode, Job, JobStatus};

use super::support::{LIMITS, ONE, TestJobs, code, copy_in, copying, done_step, in_status, killed};

fn created(job: Job, created_at: i64) -> Job {
    Job { created_at, ..job }
}

fn active(id: &str, status: JobStatus) -> Job {
    Job {
        started_at: Some(1),
        ..in_status(copying(id), status)
    }
}

#[test]
fn interrupts_and_cleans_up_active_jobs_and_runs_queued_ones_again() {
    let test = TestJobs::new(ONE);
    let was_running = active("j1", JobStatus::Running);
    let was_waiting = active("j2", JobStatus::WaitingInput);
    let older = created(copying("j3"), 3);
    let newer = created(copying("j4"), 4);
    test.seed(&[&was_running, &was_waiting, &newer, &older]);
    test.run(test.coordinator.start()).unwrap();
    assert_eq!(test.status(&was_running), JobStatus::Interrupted);
    assert_eq!(test.status(&was_waiting), JobStatus::Interrupted);
    let cleaned = test.pool.orphan_cleanups.all().remove(0);
    let mut cleaned: Vec<_> = cleaned.iter().map(|job| job.id.as_str()).collect();
    cleaned.sort_unstable();
    assert_eq!(cleaned, ["j1", "j2"]);
    assert_eq!(test.status(&older), JobStatus::Running);
    assert_eq!(test.status(&newer), JobStatus::Queued);
}

#[test]
fn remembers_files_a_killed_job_had_to_leave_and_removes_them_at_the_next_start() {
    let test = TestJobs::new(LIMITS);
    let copying = copying("j1");
    test.submit(&[&copying]);
    let left_files = vec![test_path("/media/out/.fdash-partial-x-1")];
    let left = vec![LeftFiles {
        job_id: copying.id.clone(),
        files: left_files.clone(),
    }];
    test.emit(
        &copying,
        WorkerEvent::Exited {
            reason: WorkerExitReason::Unresponsive,
            status: killed(),
            left_files,
        },
    );
    assert_eq!(test.status(&copying), JobStatus::Failed);
    // The user may remove the job from the history meanwhile.
    test.run(test.coordinator.discard(&copying.id)).unwrap();
    let start = || {
        test.run(test.coordinator.start()).unwrap();
        test.tasks.settle();
    };
    test.pool.disk_hangs.store(true, Ordering::SeqCst);
    start();
    assert_eq!(test.pool.left_cleanups.all(), std::slice::from_ref(&left));
    let remembered = test.run(test.store.left_files()).unwrap();
    assert_eq!(remembered, left);
    test.pool.disk_hangs.store(false, Ordering::SeqCst);
    start();
    assert_eq!(test.pool.left_cleanups.len(), 2);
    let remembered = test.run(test.store.left_files()).unwrap();
    assert_eq!(remembered, Vec::<LeftFiles>::new());
    start();
    assert_eq!(test.pool.left_cleanups.len(), 2);
}

#[test]
fn cleans_up_again_after_a_job_whose_cleanup_an_earlier_start_may_not_have_ended() {
    let test = TestJobs::new(LIMITS);
    let interrupted = in_status(copying("j1"), JobStatus::Interrupted);
    test.seed(&[&interrupted]);
    start(&test);
    assert_eq!(ids(&test.pool.orphan_cleanups), [["j1"]]);
}

#[test]
fn queues_or_removes_a_retry_whose_preparation_the_stop_of_the_server_cut_off() {
    for is_marked in [true, false] {
        let test = TestJobs::new(LIMITS);
        let retry = Job {
            not_resumable: Some("The server stopped while this retry was prepared".to_owned()),
            ..in_status(copying("j2"), JobStatus::Interrupted)
        };
        let failed = Job {
            // Marked last, once the retry has every step.
            retried_as: is_marked.then(|| retry.id.clone()),
            ..in_status(copying("j1"), JobStatus::Failed)
        };
        test.seed(&[&retry, &failed]);
        start(&test);
        if is_marked {
            assert_eq!(test.status(&retry), JobStatus::Running);
            assert_eq!(test.stored(&retry).not_resumable, None);
        } else {
            let gone = test.run(test.store.get(&retry.id));
            assert_eq!(code(gone), DomainErrorCode::NotFound);
        }
        assert_eq!(test.status(&failed), JobStatus::Failed);
        assert_eq!(test.pool.orphan_cleanups.all().concat(), [] as [Job; 0]);
    }
}

/// A job that a stop interrupted, after a new start whose search ends as `search` says.
fn interrupted(search: FakeSearch) -> (TestJobs, Job) {
    let test = TestJobs::new(LIMITS);
    let copying = copying("j1");
    test.submit(&[&copying]);
    test.run(test.coordinator.interrupt_running());
    test.pool.end_searches(search);
    start(&test);
    assert_eq!(ids(&test.pool.orphan_cleanups), [["j1"]]);
    (test, copying)
}

fn start(test: &TestJobs) {
    test.run(test.coordinator.start()).unwrap();
    test.tasks.settle();
}

fn ids(searches: &Recording<Vec<Job>>) -> Vec<Vec<String>> {
    let id = |job: &Job| job.id.as_str().to_owned();
    let searches = searches.all();
    searches
        .iter()
        .map(|jobs| jobs.iter().map(id).collect())
        .collect()
}

/// Ids of the jobs marked as not searched yet.
fn unsearched(test: &TestJobs) -> Vec<String> {
    let marked = test.run(test.store.unsearched_jobs()).unwrap();
    marked.iter().map(|id| id.as_str().to_owned()).collect()
}

/// It was resumed and ended well meanwhile.
fn end_well(test: &TestJobs, job: &Job) {
    test.seed(&[&in_status(job.clone(), JobStatus::Succeeded)]);
}

#[test]
fn a_search_that_was_cut_off_is_made_again_after_the_job_has_ended_until_it_ends_well() {
    let (test, job) = interrupted(FakeSearch::CutOff);
    assert_eq!(unsearched(&test), ["j1"]);
    end_well(&test, &job);
    start(&test);
    assert_eq!(unsearched(&test), ["j1"]);
    let message = "Folders of these jobs are searched again at the next start";
    let records = test.logger.records.all();
    assert!(records.iter().any(|record| record.message == message));
    test.pool.end_searches(FakeSearch::Complete);
    for _ in 0..2 {
        start(&test);
        assert_eq!(ids(&test.pool.second_searches), [["j1"], ["j1"]]);
        assert_eq!(unsearched(&test), Vec::<String>::new());
    }
}

#[test]
fn the_marks_of_a_search_end_with_it_also_while_another_one_hangs() {
    let test = TestJobs::new(LIMITS);
    let jobs = ["j1", "j2"].map(|id| in_status(copying(id), JobStatus::Succeeded));
    test.seed(&[&jobs[0], &jobs[1]]);
    let marked = jobs.each_ref().map(|job| job.id.clone());
    test.run(test.store.mark_unsearched(&marked)).unwrap();
    test.pool.unreachable.push(jobs[0].id.clone());
    start(&test);
    assert_eq!(unsearched(&test), ["j1"]);
}

#[test]
fn a_search_is_made_again_when_the_server_ended_before_it_did() {
    let (test, job) = interrupted(FakeSearch::Endless);
    assert_eq!(unsearched(&test), ["j1"]);
    end_well(&test, &job);
    test.pool.end_searches(FakeSearch::Complete);
    start(&test);
    assert_eq!(ids(&test.pool.second_searches), [["j1"]]);
    assert_eq!(unsearched(&test), Vec::<String>::new());
}

#[test]
fn a_search_that_looked_everywhere_is_not_repeated() {
    let (test, job) = interrupted(FakeSearch::Complete);
    assert_eq!(unsearched(&test), Vec::<String>::new());
    end_well(&test, &job);
    start(&test);
    assert!(test.pool.second_searches.is_empty());
}

#[test]
fn an_interrupted_job_stays_with_the_usual_search() {
    let (test, _) = interrupted(FakeSearch::CutOff);
    test.pool.end_searches(FakeSearch::Complete);
    start(&test);
    assert!(test.pool.second_searches.is_empty());
    assert_eq!(ids(&test.pool.orphan_cleanups), [["j1"], ["j1"]]);
    assert_eq!(unsearched(&test), Vec::<String>::new());
}

#[test]
fn passes_recorded_steps_to_a_resumed_job_and_discards_an_interrupted_one_on_cancel() {
    let test = TestJobs::new(LIMITS);
    let interrupted = in_status(copying("j1"), JobStatus::Interrupted);
    test.seed(&[&interrupted]);
    let steps = [done_step()];
    test.run(test.store.save_steps(&interrupted.id, &steps))
        .unwrap();
    let resumed = test.run(test.coordinator.resume(&interrupted.id)).unwrap();
    assert_eq!((resumed.status, resumed.attempt), (JobStatus::Running, 2));
    let worker = test.worker(&interrupted);
    let page = worker.request.recorded_steps.page(RecordedStepPageRequest {
        whole_operations: false,
        after: None,
        limit: 10,
    });
    let page = test.run(page).unwrap();
    assert_eq!(page.steps.len(), 1);
    assert_eq!(page.steps[0].step_ref, done_step().step_ref);
    assert!(!page.more);
    let again = test.run(test.coordinator.resume(&interrupted.id));
    assert_eq!(code(again), DomainErrorCode::InvalidTransition);

    let discarded = in_status(copying("j2"), JobStatus::Interrupted);
    test.seed(&[&discarded]);
    test.run(test.coordinator.cancel(&discarded.id)).unwrap();
    assert_eq!(test.status(&discarded), JobStatus::Cancelled);
}

#[test]
fn refuses_to_resume_a_job_that_is_not_resumable() {
    let test = TestJobs::new(LIMITS);
    let broken = Job {
        not_resumable: Some("stored in an unknown format".to_owned()),
        ..in_status(copying("j1"), JobStatus::Interrupted)
    };
    test.seed(&[&broken]);
    let refused = test.run(test.coordinator.resume(&broken.id));
    assert_eq!(code(refused), DomainErrorCode::InvalidTransition);
    assert!(test.pool.workers.is_empty());
}

#[test]
fn publishes_the_queued_status_of_a_resumed_job_that_waits_for_a_slot() {
    let test = TestJobs::new(ONE);
    test.submit(&[&copying("j1")]);
    let interrupted = in_status(copying("j2"), JobStatus::Interrupted);
    test.seed(&[&interrupted]);
    let resumed = test.run(test.coordinator.resume(&interrupted.id)).unwrap();
    assert_eq!((resumed.status, resumed.attempt), (JobStatus::Queued, 2));
    assert_eq!(test.status(&interrupted), JobStatus::Queued);
    assert_eq!(test.published(&interrupted), [JobStatus::Queued]);
}

#[test]
fn fails_queued_jobs_that_cannot_run_instead_of_starting_them() {
    let test = TestJobs::new(LIMITS);
    let unreadable = Job {
        attempt: 2,
        not_resumable: Some("its steps were recorded in format 0".to_owned()),
        ..created(copy_in("j1", "a"), 1)
    };
    let without_plan = Job {
        plan: None,
        ..created(copy_in("j2", "b"), 2)
    };
    let fine = created(copy_in("j3", "c"), 3);
    test.seed(&[&unreadable, &without_plan, &fine]);
    test.run(test.coordinator.start()).unwrap();
    let stored = test.stored(&unreadable);
    assert_eq!(stored.status, JobStatus::Failed);
    let error = stored.error.unwrap();
    assert_eq!(error.code, DomainErrorCode::Unsupported);
    assert!(error.message.contains("format 0"));
    let reason = error.details.unwrap().get("reason").cloned();
    assert_eq!(reason, Some("notResumable".into()));
    assert_eq!(test.status(&without_plan), JobStatus::Failed);
    assert_eq!(test.status(&fine), JobStatus::Running);
    assert_eq!(test.pool.workers.len(), 1);
}
