//! Counterpart of `job-coordinator.test.ts`: a new start, and jobs that run again.

use std::sync::atomic::Ordering;

use fdash_application::ports::{
    JobRepository, JobScheduler, LeftFiles, RecordedStepPageRequest, WorkerEvent, WorkerExitReason,
};
use fdash_application::testing::test_path;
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
