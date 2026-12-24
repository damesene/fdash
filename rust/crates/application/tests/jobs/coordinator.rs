//! Counterpart of `job-coordinator.test.ts`: the lanes, the ends and the order.

use std::sync::atomic::Ordering;

use fdash_application::CoreEvent;
use fdash_application::jobs::JobCoordinatorLimits;
use fdash_application::ports::{
    ExitStatus, JobRepository, JobScheduler, RecordedStepPageRequest, WorkerEvent, WorkerExitReason,
};
use fdash_application::testing::test_path;
use fdash_domain::{
    DomainErrorCode, Job, JobId, JobPhase, JobProgress, JobStatus, Operation, UserIdentity,
};
use fdash_json::Json;
use futures_util::future::join;

use super::support::{
    LIMITS, ONE, TestJobs, code, copy_in, copying, done_step, failed, in_status, job, killed,
    making_folder,
};

const ALL_STEPS: RecordedStepPageRequest = RecordedStepPageRequest {
    whole_operations: false,
    after: None,
    limit: 10,
};

#[test]
fn runs_a_job_records_steps_and_finishes_it_with_the_workers_result() {
    let test = TestJobs::new(LIMITS);
    let copying = copying("j1");
    test.submit(&[&copying]);
    assert_eq!(test.status(&copying), JobStatus::Running);
    let worker = test.worker(&copying);
    worker.emit(WorkerEvent::Progress(JobProgress {
        phase: JobPhase::Working,
        bytes_done: 5,
        items_done: 1,
        ..JobProgress::INITIAL
    }));
    worker.emit(WorkerEvent::StepsDone(vec![done_step()]));
    test.succeed(&copying);
    assert_eq!(test.status(&copying), JobStatus::Succeeded);
    let steps = test.run(test.store.recorded_steps(&copying.id, ALL_STEPS));
    assert_eq!(steps.unwrap().steps.len(), 1);
    let events = test.events.events.all();
    let progress = |event: &&CoreEvent| matches!(event, CoreEvent::JobProgress { .. });
    assert_eq!(events.iter().filter(progress).count(), 1);
    let expected = [JobStatus::Queued, JobStatus::Running, JobStatus::Succeeded];
    assert_eq!(test.published(&copying), expected);
}

#[test]
fn limits_normal_jobs_globally_and_per_root_and_lets_a_job_for_a_free_root_pass() {
    let test = TestJobs::new(JobCoordinatorLimits {
        max_concurrent: 3,
        ..LIMITS
    });
    let [first, second, third] = ["j1", "j2", "j3"].map(copying);
    let other = copy_in("j4", "music");
    let last = copy_in("j5", "photos");
    test.submit(&[&first, &second, &third, &other, &last]);
    assert_eq!(test.status(&third), JobStatus::Queued);
    assert_eq!(test.status(&other), JobStatus::Running);
    assert_eq!(test.status(&last), JobStatus::Queued);
    test.succeed(&first);
    assert_eq!(test.status(&third), JobStatus::Running);
    assert_eq!(test.status(&last), JobStatus::Queued);
}

#[test]
fn keeps_a_fast_lane_for_small_metadata_plans() {
    let test = TestJobs::new(ONE);
    let (big, waiting, small) = (copying("j1"), copying("j2"), making_folder("j3"));
    test.submit(&[&big, &waiting, &small]);
    assert_eq!(test.status(&waiting), JobStatus::Queued);
    assert_eq!(test.status(&small), JobStatus::Running);
    // Deleting is no metadata: a folder can hold a lot.
    let path = test_path("/media/x");
    let deleting = job("j4", vec![Operation::Delete { path }]);
    test.succeed(&small);
    test.submit(&[&deleting]);
    assert_eq!(test.status(&deleting), JobStatus::Queued);
}

#[test]
fn runs_small_plans_in_the_normal_lane_when_the_fast_lane_has_no_slots() {
    let test = TestJobs::new(JobCoordinatorLimits {
        fast_lane_slots: 0,
        ..ONE
    });
    let (small, next) = (making_folder("j1"), making_folder("j2"));
    test.submit(&[&small, &next]);
    assert_eq!(test.status(&small), JobStatus::Running);
    assert_eq!(test.status(&next), JobStatus::Queued);
    test.succeed(&small);
    assert_eq!(test.status(&next), JobStatus::Running);
}

#[test]
fn cancels_a_queued_job_at_once_and_a_running_one_through_the_worker() {
    let test = TestJobs::new(ONE);
    let (running, queued) = (copying("j1"), copying("j2"));
    test.submit(&[&running, &queued]);
    test.run(test.coordinator.cancel(&queued.id)).unwrap();
    assert_eq!(test.status(&queued), JobStatus::Cancelled);
    test.run(test.coordinator.cancel(&running.id)).unwrap();
    assert_eq!(test.status(&running), JobStatus::Cancelling);
    let worker = test.worker(&running);
    assert_eq!(worker.cancel_reasons.all(), ["user"]);
    test.run(test.coordinator.cancel(&running.id)).unwrap();
    assert_eq!(worker.cancel_reasons.all(), ["user"]);
    test.exit(&running, WorkerExitReason::KilledAfterCancel, killed());
    assert_eq!(test.status(&running), JobStatus::Cancelled);
    let late = test.run(test.coordinator.cancel(&running.id));
    assert_eq!(code(late), DomainErrorCode::InvalidTransition);
}

#[test]
fn counts_a_job_that_finished_before_its_cancel_took_effect_as_cancelled() {
    let test = TestJobs::new(LIMITS);
    let copying = copying("j1");
    test.submit(&[&copying]);
    test.run(test.coordinator.cancel(&copying.id)).unwrap();
    test.succeed(&copying);
    assert_eq!(test.status(&copying), JobStatus::Cancelled);
}

#[test]
fn fails_a_job_whose_worker_crashes_hangs_or_breaks_the_protocol_and_keeps_the_others() {
    let test = TestJobs::new(LIMITS);
    let [crashing, hanging, broken] =
        [("j1", "a"), ("j2", "b"), ("j3", "c")].map(|(id, root)| copy_in(id, root));
    let healthy = copy_in("j4", "d");
    test.submit(&[&crashing, &hanging, &broken, &healthy]);
    test.exit(&crashing, WorkerExitReason::Crashed, ExitStatus::Code(137));
    test.exit(&hanging, WorkerExitReason::Unresponsive, killed());
    test.exit(&broken, WorkerExitReason::ProtocolError, killed());
    let error_of = |job: &Job| test.stored(job).error.unwrap();
    let crash = error_of(&crashing);
    assert_eq!(crash.code, DomainErrorCode::WorkerCrashed);
    let details = crash.details.unwrap();
    assert_eq!(details.get("exitCode"), Some(&Json::from(137)));
    assert_eq!(error_of(&hanging).code, DomainErrorCode::WorkerUnresponsive);
    assert_eq!(error_of(&broken).code, DomainErrorCode::ProtocolError);
    assert_eq!(test.status(&healthy), JobStatus::Running);
}

#[test]
fn fails_a_job_whose_worker_cannot_be_started_and_goes_on_with_the_queue() {
    let test = TestJobs::new(ONE);
    test.pool.fail_next_start.store(true, Ordering::SeqCst);
    let (failing, next) = (copying("j1"), copying("j2"));
    test.submit(&[&failing, &next]);
    assert_eq!(test.status(&failing), JobStatus::Failed);
    assert_eq!(test.status(&next), JobStatus::Running);
}

#[test]
fn reports_a_worker_failure_with_its_error() {
    let test = TestJobs::new(LIMITS);
    let copying = copying("j1");
    test.submit(&[&copying]);
    let full = failed(DomainErrorCode::NoSpace, "The target is full");
    test.emit(&copying, full);
    test.exit(&copying, WorkerExitReason::Completed, ExitStatus::Code(0));
    let stored = test.stored(&copying);
    assert_eq!(stored.status, JobStatus::Failed);
    assert_eq!(stored.error.unwrap().code, DomainErrorCode::NoSpace);
}

#[test]
fn serialises_resume_and_discard_of_one_interrupted_job() {
    let test = TestJobs::new(LIMITS);
    let interrupted = in_status(copying("j1"), JobStatus::Interrupted);
    test.seed(&[&interrupted]);
    let (resumed, discarded) = test.run(join(
        test.coordinator.resume(&interrupted.id),
        test.coordinator.discard(&interrupted.id),
    ));
    assert!(resumed.is_ok());
    assert_eq!(code(discarded), DomainErrorCode::InvalidTransition);
    assert_eq!(test.status(&interrupted), JobStatus::Running);
    assert_eq!(test.pool.workers.len(), 1);
    assert_eq!(test.removed(), Vec::<JobId>::new());

    let test = TestJobs::new(LIMITS);
    test.seed(&[&interrupted]);
    let (discarded, resumed) = test.run(join(
        test.coordinator.discard(&interrupted.id),
        test.coordinator.resume(&interrupted.id),
    ));
    assert!(discarded.is_ok());
    assert_eq!(code(resumed), DomainErrorCode::NotFound);
    let stored = test.run(test.store.get(&interrupted.id));
    assert_eq!(code(stored), DomainErrorCode::NotFound);
    assert!(test.pool.workers.is_empty());
    let removal = CoreEvent::JobRemoved {
        job_id: interrupted.id,
        owner_id: UserIdentity::owner().id,
    };
    assert_eq!(test.events.events.all(), [removal]);
}

#[test]
fn removes_finished_jobs_with_an_event_and_refuses_queued_and_active_ones() {
    let test = TestJobs::new(ONE);
    let (running, queued) = (copying("j1"), copying("j2"));
    test.submit(&[&running, &queued]);
    for job in [&running, &queued] {
        let refused = test.run(test.coordinator.discard(&job.id));
        assert_eq!(code(refused), DomainErrorCode::InvalidTransition);
    }
    test.succeed(&running);
    test.run(test.coordinator.discard(&running.id)).unwrap();
    let gone = test.run(test.store.get(&running.id));
    assert_eq!(code(gone), DomainErrorCode::NotFound);
    assert_eq!(test.removed(), std::slice::from_ref(&running.id));
    let missing = test.run(test.coordinator.discard(&running.id));
    assert_eq!(code(missing), DomainErrorCode::NotFound);
}

#[test]
fn saves_a_plans_job_once_when_it_is_submitted_twice_at_the_same_time() {
    let test = TestJobs::new(LIMITS);
    let copying = copying("j1");
    let (first, second) = test.run(join(
        test.coordinator.submit(copying.clone()),
        test.coordinator.submit(copying.clone()),
    ));
    assert_eq!(first.unwrap().status, JobStatus::Running);
    assert_eq!(second.unwrap().status, JobStatus::Running);
    assert_eq!(test.pool.workers.len(), 1);
    assert_eq!(
        test.published(&copying),
        [JobStatus::Queued, JobStatus::Running]
    );
    // After it finished, a late repeat answers the stored job and runs nothing.
    test.succeed(&copying);
    let late = test.run(test.coordinator.submit(copying));
    assert_eq!(late.unwrap().status, JobStatus::Succeeded);
    assert_eq!(test.pool.workers.len(), 1);
}

#[test]
fn refuses_to_submit_a_job_that_is_not_queued() {
    let test = TestJobs::new(LIMITS);
    let draft = in_status(copying("j1"), JobStatus::Draft);
    let refused = test.run(test.coordinator.submit(draft));
    assert_eq!(code(refused), DomainErrorCode::InvalidTransition);
}

/// No counterpart: a promise cannot be dropped.
#[test]
fn a_request_nobody_waits_for_any_more_still_ends() {
    let test = TestJobs::new(LIMITS);
    let copying = copying("j1");
    {
        let submitting = test.coordinator.submit(copying.clone());
        let mut submitting = std::pin::pin!(submitting);
        let waker = std::task::Waker::noop();
        let mut context = std::task::Context::from_waker(waker);
        assert!(submitting.as_mut().poll(&mut context).is_pending());
    }
    test.tasks.settle();
    assert_eq!(test.status(&copying), JobStatus::Running);
}
