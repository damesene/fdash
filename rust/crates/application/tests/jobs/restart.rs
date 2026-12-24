//! Counterpart of `job-coordinator-restart.test.ts`.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use fdash_application::jobs::JobCoordinatorLimits;
use fdash_application::ports::{
    JobRepository, JobScheduler, RecordedStepPageRequest, WorkerEvent, WorkerResult,
};
use fdash_application::testing::{Recording, test_path};
use fdash_application::{CoreEvent, RestartJobs};
use fdash_domain::JobStatus;

use super::support::{ONE, TestJobs, copying, done_step};
use fdash_application::ports::WorkerExitReason;

const NORMAL_LANE_ONLY: JobCoordinatorLimits = JobCoordinatorLimits {
    fast_lane_slots: 0,
    ..ONE
};

/// The jobs, and the numbers of running jobs its listener heard.
fn setup() -> (TestJobs, Recording<usize>) {
    let test = TestJobs::new(NORMAL_LANE_ONLY);
    let counts = Recording::default();
    let heard = counts.clone();
    let listener = Arc::new(move |count| heard.push(count));
    test.coordinator.on_running_jobs_changed(listener);
    (test, counts)
}

#[test]
fn holds_queued_jobs_marks_them_for_clients_and_starts_them_when_the_hold_ends() {
    let (test, counts) = setup();
    let (running, waiting) = (copying("j1"), copying("j2"));
    test.submit(&[&running]);
    test.run(test.coordinator.hold_queued(true));
    test.submit(&[&waiting]);
    assert!(test.live(&waiting).unwrap().held_for_restart);
    let last = test.events.events.all().pop().unwrap();
    let CoreEvent::JobUpdated {
        job,
        held_for_restart,
    } = last
    else {
        panic!("not a job: {last:?}");
    };
    assert_eq!((&job.id, held_for_restart), (&waiting.id, true));
    test.succeed(&running);
    // The slot is free, but the hold keeps the next job queued.
    assert_eq!(test.status(&waiting), JobStatus::Queued);
    assert_eq!(test.coordinator.running_jobs(), 0);
    assert_eq!(counts.all(), [1, 0]);
    test.run(test.coordinator.hold_queued(false));
    assert_eq!(test.status(&waiting), JobStatus::Running);
    assert!(!test.live(&waiting).unwrap().held_for_restart);
}

#[test]
fn interrupts_running_jobs_so_they_resume_after_the_restart() {
    let (test, _) = setup();
    let running = copying("j1");
    test.submit(&[&running]);
    let worker = test.worker(&running);
    let cancelled = WorkerResult::Cancelled { result: None };
    worker
        .last_events
        .push(WorkerEvent::StepsDone(vec![done_step()]));
    worker.last_events.push(WorkerEvent::Result(cancelled));
    test.run(test.coordinator.interrupt_running());
    assert!(worker.is_stopped());
    // Its last answer does not make it a cancelled job, and its last steps are kept for the resume.
    assert_eq!(test.status(&running), JobStatus::Interrupted);
    let all = RecordedStepPageRequest {
        after: None,
        limit: 10,
    };
    let steps = test.run(test.store.recorded_steps(&running.id, all));
    assert_eq!(steps.unwrap().steps.len(), 1);
    assert_eq!(test.coordinator.running_jobs(), 0);
    // It can run again in this process, and nothing of its old worker reaches the new one.
    test.run(test.coordinator.resume(&running.id)).unwrap();
    test.tasks.settle();
    assert_eq!(test.status(&running), JobStatus::Running);
}

#[test]
fn leaves_a_job_whose_worker_cannot_be_ended_to_the_next_start_and_goes_on() {
    let (test, _) = setup();
    let stuck = copying("j1");
    test.submit(&[&stuck]);
    test.worker(&stuck).stuck.store(true, Ordering::SeqCst);
    test.run(test.coordinator.interrupt_running());
    assert_eq!(test.coordinator.running_jobs(), 0);
    // Not settled: the next start looks for the worker of a job that was running (`recovery.rs`).
    assert_eq!(test.status(&stuck), JobStatus::Running);
    test.run(test.coordinator.start()).unwrap();
    assert_eq!(test.status(&stuck), JobStatus::Interrupted);
    assert_eq!(test.pool.orphan_cleanups.all()[0][0].id, stuck.id);
}

/// No counterpart: in the Node core these files of a stopped worker are lost.
#[test]
fn remembers_what_a_stopped_worker_had_to_leave() {
    let (test, _) = setup();
    let running = copying("j1");
    test.submit(&[&running]);
    let left_files = vec![test_path("/media/.fdash-partial-x-1")];
    test.worker(&running).last_events.push(WorkerEvent::Exited {
        reason: WorkerExitReason::KilledAfterCancel,
        status: super::support::killed(),
        left_files: left_files.clone(),
    });
    test.run(test.coordinator.interrupt_running());
    let left = test.run(test.store.left_files()).unwrap();
    assert_eq!(left[0].files, left_files);
}
