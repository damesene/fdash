//! Counterpart of `job-coordinator.test.ts`: jobs that wait for an answer.

use fdash_application::ports::{ExitStatus, JobScheduler, WorkerEvent, WorkerExitReason};
use fdash_domain::{DomainErrorCode, JobStatus};

use super::support::{LIMITS, TestJobs, code, conflict, copying, killed, skip};

#[test]
fn asks_a_question_waits_and_forwards_the_answer() {
    let test = TestJobs::new(LIMITS);
    let copying = copying("j1");
    test.submit(&[&copying]);
    let early = test.run(test.coordinator.answer(&copying.id, skip("q1")));
    assert_eq!(code(early), DomainErrorCode::InvalidTransition);
    test.emit(&copying, WorkerEvent::Question(conflict()));
    assert_eq!(test.status(&copying), JobStatus::WaitingInput);
    let live = test.live(&copying).unwrap();
    assert_eq!(live.question, Some(conflict()));
    assert_eq!(test.questions(), [conflict()]);
    let wrong = test.run(test.coordinator.answer(&copying.id, skip("q2")));
    assert_eq!(code(wrong), DomainErrorCode::ValidationError);
    let answered = test.run(test.coordinator.answer(&copying.id, skip("q1")));
    answered.unwrap();
    assert_eq!(test.status(&copying), JobStatus::Running);
    assert_eq!(test.worker(&copying).answers.all(), [skip("q1")]);
    assert_eq!(test.live(&copying).unwrap().question, None);
}

#[test]
fn publishes_a_question_whose_waiting_status_cannot_be_saved_and_goes_on_with_the_answer() {
    // R-B3: the worker waits for an answer either way; the question must reach the user.
    let test = TestJobs::new(LIMITS);
    let copying = copying("j1");
    test.submit(&[&copying]);
    test.store.refuse_saves_of(|_| true);
    test.emit(&copying, WorkerEvent::Question(conflict()));
    assert_eq!(test.status(&copying), JobStatus::Running);
    let live = test.live(&copying).unwrap();
    assert_eq!(live.job.status, JobStatus::WaitingInput);
    assert_eq!(live.question, Some(conflict()));
    assert_eq!(test.questions(), [conflict()]);
    let expected = [
        JobStatus::Queued,
        JobStatus::Running,
        JobStatus::WaitingInput,
    ];
    assert_eq!(test.published(&copying), expected);
    test.store.save_again();
    let answered = test.run(test.coordinator.answer(&copying.id, skip("q1")));
    answered.unwrap();
    assert_eq!(test.worker(&copying).answers.all(), [skip("q1")]);
    assert_eq!(test.status(&copying), JobStatus::Running);
    assert_eq!(test.live_status(&copying), Some(JobStatus::Running));
}

#[test]
fn cancels_a_job_waiting_for_input_through_its_worker() {
    let test = TestJobs::new(LIMITS);
    let copying = copying("j1");
    test.submit(&[&copying]);
    test.emit(&copying, WorkerEvent::Question(conflict()));
    test.run(test.coordinator.cancel(&copying.id)).unwrap();
    assert_eq!(test.status(&copying), JobStatus::Cancelling);
    assert_eq!(test.worker(&copying).cancel_reasons.all(), ["user"]);
    assert_eq!(test.live(&copying).unwrap().question, None);
    test.exit(&copying, WorkerExitReason::KilledAfterCancel, killed());
    let expected = [
        JobStatus::Queued,
        JobStatus::Running,
        JobStatus::WaitingInput,
        JobStatus::Cancelling,
        JobStatus::Cancelled,
    ];
    assert_eq!(test.published(&copying), expected);
    assert_eq!(test.status(&copying), JobStatus::Cancelled);
}

#[test]
fn fails_a_job_whose_worker_ends_while_it_waits_for_input() {
    let test = TestJobs::new(LIMITS);
    let copying = copying("j1");
    test.submit(&[&copying]);
    let worker = test.worker(&copying);
    worker.emit(WorkerEvent::Question(conflict()));
    test.exit(&copying, WorkerExitReason::Crashed, ExitStatus::Code(1));
    let stored = test.stored(&copying);
    assert_eq!(stored.status, JobStatus::Failed);
    assert_eq!(stored.error.unwrap().code, DomainErrorCode::WorkerCrashed);
    assert_eq!(test.live(&copying), None);
    let expected = [
        JobStatus::Queued,
        JobStatus::Running,
        JobStatus::WaitingInput,
        JobStatus::Failed,
    ];
    assert_eq!(test.published(&copying), expected);
}
