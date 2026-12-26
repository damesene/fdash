//! What a restart does with queued and running jobs.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use fdash_application::jobs::JobCoordinatorLimits;
use fdash_application::ports::{
    ExitStatus, JobRepository, JobScheduler, RecordedStepPageRequest, WorkerEvent, WorkerResult,
};
use fdash_application::testing::{Recording, test_path};
use fdash_application::{CoreEvent, RestartJobs};
use fdash_domain::{
    EntryKind, FolderChange, IntendedStep, ItemMark, JobFolder, JobStatus, JobStep, Proof,
    RecordedOutcome, StepIntent, StepRef,
};

use super::support::{ONE, TestJobs, copying, done_step};
use fdash_application::ports::WorkerExitReason;

const ALL_STEPS: RecordedStepPageRequest = RecordedStepPageRequest {
    whole_operations: false,
    after: None,
    limit: 10,
};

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
    let steps = test.run(test.store.recorded_steps(&running.id, ALL_STEPS));
    assert_eq!(steps.unwrap().steps.len(), 1);
    assert_eq!(test.coordinator.running_jobs(), 0);
    // It can run again in this process, and nothing of its old worker reaches the new one.
    test.run(test.coordinator.resume(&running.id)).unwrap();
    test.tasks.settle();
    assert_eq!(test.status(&running), JobStatus::Running);
}

/// Its events are handled while it stops: a worker that gets no answer is killed.
#[test]
fn stores_what_a_stopping_worker_still_records_in_order_and_answers_it() {
    let (test, _) = setup();
    let running = copying("j1");
    test.submit(&[&running]);
    let worker = test.worker(&running);
    let step = |index: usize| IntendedStep {
        operation_index: index,
        step_ref: StepRef::new(index, &[]),
        source: test_path(&format!("/media/a{index}")),
        target: test_path(&format!("/media/b{index}")),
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
            lookalike: true,
            emptied: false,
            copied: true,
            proof: Proof::Strong,
            edit: None,
        },
    };
    let done = |index: usize| JobStep {
        operation_index: index,
        step_ref: StepRef::new(index, &[]),
        source: Some(step(index).source),
        target: Some(step(index).target),
        ..done_step()
    };
    let steps = vec![step(1), step(2)];
    let folder = JobFolder {
        operation_index: 2,
        path: test_path("/media/old"),
        change: FolderChange::Removed,
    };
    for event in [
        WorkerEvent::StepsDone(vec![done(0)]),
        WorkerEvent::StepsIntended { batch: 7, steps },
        WorkerEvent::StepsDone(vec![done(1)]),
        WorkerEvent::FoldersChanged(vec![folder.clone()]),
    ] {
        worker.last_events.push(event);
    }
    test.run(test.coordinator.interrupt_running());
    assert!(!worker.is_killed());
    assert_eq!(worker.recorded_batches.all(), [(7, true)]);
    let ended = |index: usize| RecordedOutcome::Done {
        target: Some(step(index).target),
        intent: None,
    };
    let started = RecordedOutcome::Started {
        target: step(2).target,
        intent: step(2).intent,
    };
    let recorded = test.run(test.store.recorded_steps(&running.id, ALL_STEPS));
    let recorded = recorded.unwrap().steps.into_iter();
    let outcomes: Vec<_> = recorded.map(|step| step.outcome).collect();
    assert_eq!(outcomes, [ended(0), ended(1), started]);
    // For a later undo.
    let kept = test.store.ended_steps_of(&running.id);
    assert_eq!(kept[1], (done(1), Some(step(1).intent)));
    assert_eq!(test.store.folders_of(&running.id), [folder]);
    assert_eq!(test.status(&running), JobStatus::Interrupted);
    // The task that listened to the worker has ended with it.
    test.tasks.settle();
    assert_eq!(Arc::strong_count(&worker), 2);
}

#[test]
fn remembers_the_files_left_by_a_worker_that_ended_just_before_the_restart() {
    let (test, _) = setup();
    let running = copying("j1");
    test.submit(&[&running]);
    let left_files = vec![test_path("/media/out/.fdash-partial-x-1")];
    // Nobody has handled it yet when the restart begins.
    test.worker(&running).emit(WorkerEvent::Exited {
        reason: WorkerExitReason::Crashed,
        status: ExitStatus::Code(1),
        left_files: left_files.clone(),
    });
    test.run(test.coordinator.interrupt_running());
    let left = test.run(test.store.left_files()).unwrap();
    assert_eq!(left[0].files, left_files);
    assert!(!test.stored(&running).status.is_active());
}

#[test]
fn leaves_a_job_whose_worker_cannot_be_ended_to_the_next_start_and_goes_on() {
    let (test, _) = setup();
    let stuck = copying("j1");
    test.submit(&[&stuck]);
    let worker = test.worker(&stuck);
    worker.stuck.store(true, Ordering::SeqCst);
    // Nobody has handled it yet when the restart begins.
    worker.emit(WorkerEvent::StepsDone(vec![done_step()]));
    test.run(test.coordinator.interrupt_running());
    assert_eq!(test.coordinator.running_jobs(), 0);
    let recorded = test.run(test.store.recorded_steps(&stuck.id, ALL_STEPS));
    assert_eq!(recorded.unwrap().steps.len(), 1);
    // Not settled: the next start looks for the worker of a job that was running (`recovery.rs`).
    assert_eq!(test.status(&stuck), JobStatus::Running);
    test.run(test.coordinator.start()).unwrap();
    assert_eq!(test.status(&stuck), JobStatus::Interrupted);
    assert_eq!(test.pool.orphan_cleanups.all()[0][0].id, stuck.id);
}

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
