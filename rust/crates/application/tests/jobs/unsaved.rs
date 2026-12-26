//! The coordinator with a store that fails.

use std::sync::atomic::Ordering;

use fdash_application::ports::{JobScheduler, WorkerEvent};
use fdash_application::testing::test_path;
use fdash_domain::{
    DomainErrorCode, EntryKind, IntendedStep, ItemMark, Job, JobStatus, Proof, StepIntent, StepRef,
};

use super::support::{LIMITS, TestJobs, code, copy_in, copying, in_status};

#[test]
fn keeps_a_job_queued_when_its_running_status_cannot_be_saved_and_starts_it_later() {
    let test = TestJobs::new(LIMITS);
    test.store.refuse_saves_of(|_| true);
    let refused = test.run(test.coordinator.submit(copy_in("j1", "a")));
    assert_eq!(code(refused), DomainErrorCode::IoError);
    let later = copy_in("j2", "b");
    test.store
        .refuse_saves_of(|job| job.status == JobStatus::Running);
    let submitted = test.run(test.coordinator.submit(later.clone())).unwrap();
    assert_eq!(submitted.status, JobStatus::Queued);
    assert_eq!(test.status(&later), JobStatus::Queued);
    assert!(test.pool.workers.is_empty());
    test.store.save_again();
    test.submit(&[&copy_in("j3", "c")]);
    assert_eq!(test.status(&later), JobStatus::Running);
    assert!(test.pool.worker_for(&later.id).is_some());
}

#[test]
fn keeps_an_unsaved_status_in_memory_so_the_job_can_still_be_resumed() {
    let test = TestJobs::new(LIMITS);
    let was_running = Job {
        started_at: Some(1),
        ..in_status(copying("j1"), JobStatus::Running)
    };
    test.seed(&[&was_running]);
    test.store.refuse_saves_of(|_| true);
    test.run(test.coordinator.start()).unwrap();
    assert_eq!(test.status(&was_running), JobStatus::Running);
    let live = test.live_status(&was_running);
    assert_eq!(live, Some(JobStatus::Interrupted));
    assert_eq!(test.published(&was_running), [JobStatus::Interrupted]);
    assert_eq!(test.pool.orphan_cleanups.all()[0][0].id, was_running.id);
    test.store.save_again();
    let resumed = test.run(test.coordinator.resume(&was_running.id)).unwrap();
    assert_eq!((resumed.status, resumed.attempt), (JobStatus::Running, 2));
    assert_eq!(test.live_status(&was_running), Some(JobStatus::Running));
    assert_eq!(test.status(&was_running), JobStatus::Running);
}

#[test]
fn keeps_the_final_status_of_a_job_whose_save_fails_when_its_worker_ends() {
    let test = TestJobs::new(LIMITS);
    let copying = copying("j1");
    test.submit(&[&copying]);
    test.store.refuse_saves_of(|_| true);
    test.succeed(&copying);
    assert_eq!(test.live_status(&copying), Some(JobStatus::Succeeded));
    test.store.save_again();
    test.run(test.coordinator.discard(&copying.id)).unwrap();
    assert_eq!(test.live(&copying), None);
}

/// The worker changes nothing before its intents are stored (ADR-0039).
#[test]
fn stores_the_steps_a_worker_is_about_to_begin_before_it_may() {
    let test = TestJobs::new(LIMITS);
    let copying = copying("j1");
    test.submit(&[&copying]);
    let step = IntendedStep {
        operation_index: 0,
        step_ref: StepRef::new(0, &[]),
        source: test_path("/media/a"),
        target: test_path("/media/b"),
        intent: StepIntent {
            source: ItemMark {
                kind: EntryKind::File,
                size: Some(1),
                mtime_ms: 1,
                identity: None,
                born: None,
                born_uncertain: false,
            },
            replaced: false,
            lookalike: false,
            emptied: false,
            copied: false,
            proof: Proof::Strong,
            edit: None,
        },
    };
    let steps = vec![step.clone()];
    let intended = |batch| WorkerEvent::StepsIntended {
        batch,
        steps: steps.clone(),
    };
    test.emit(&copying, intended(7));
    assert_eq!(test.store.intents_of(&copying.id), [step]);
    assert_eq!(test.worker(&copying).recorded_batches.all(), [(7, true)]);
    // An edit is not made without its record, so the worker has to know.
    test.store.refuses_intents.store(true, Ordering::SeqCst);
    test.emit(&copying, intended(8));
    let answered = test.worker(&copying).recorded_batches.all();
    assert_eq!(answered, [(7, true), (8, false)]);
}

#[test]
fn a_retry_that_cannot_be_saved_leaves_the_failed_job_as_it_was() {
    let test = TestJobs::new(LIMITS);
    let failed = in_status(copying("j1"), JobStatus::Failed);
    test.seed(&[&failed]);
    test.store.refuse_saves_of(|job| job.id.as_str() == "j2");
    let retry = copying("j2");
    let refused = test.run(test.coordinator.retry(&failed.id, retry.clone()));
    assert_eq!(code(refused), DomainErrorCode::IoError);
    assert_eq!(test.stored(&failed).retried_as, None);
    test.store.save_again();
    let retried = test.run(test.coordinator.retry(&failed.id, retry.clone()));
    assert_eq!(retried.unwrap().status, JobStatus::Running);
    assert_eq!(test.stored(&failed).retried_as, Some(retry.id.clone()));
    let twice = test.run(test.coordinator.retry(&failed.id, copying("j3")));
    assert_eq!(code(twice), DomainErrorCode::Conflict);
}
