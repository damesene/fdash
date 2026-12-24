//! Counterpart of `job-state-machine.test.ts`. That any walk keeps to the table is a property
//! (`tests/properties/jobs.rs`).

use std::sync::Arc;

use fdash_domain::{
    ConflictPolicy, DomainError, DomainErrorCode, Job, JobProgress, JobStatus, Plan, PlanOrigin,
    create_plan_job, transition_job,
};

use crate::support::{message, new_job, plan_id};

fn with_status(status: JobStatus) -> Job {
    let plan = Plan {
        id: plan_id("p1"),
        title: "t".into(),
        origin: PlanOrigin::Core,
        operations: Vec::new(),
        conflict_policy: ConflictPolicy::Ask,
    };
    Job {
        status,
        ..create_plan_job(new_job("j1", 1_000), Arc::new(plan), None)
    }
}

fn change(job: &Job, to: JobStatus, now: i64) -> Job {
    transition_job(job, to, now, None).expect("an allowed transition")
}

#[test]
fn matches_the_table_in_the_brief_exactly() {
    use JobStatus::{
        Cancelled, Cancelling, Draft, Failed, Interrupted, Queued, Running, Succeeded, WaitingInput,
    };
    let table: [(JobStatus, &[JobStatus]); 9] = [
        (Draft, &[Queued, Cancelled]),
        (Queued, &[Running, Cancelled]),
        (
            Running,
            &[WaitingInput, Cancelling, Succeeded, Failed, Interrupted],
        ),
        (WaitingInput, &[Running, Cancelling, Interrupted]),
        (Cancelling, &[Cancelled, Failed, Interrupted]),
        (Succeeded, &[]),
        (Failed, &[]),
        (Cancelled, &[]),
        (Interrupted, &[Queued, Cancelled]),
    ];
    assert_eq!(table.map(|(status, _)| status), JobStatus::ALL);
    for (status, next) in table {
        assert_eq!(status.next(), next, "{status}");
    }
}

#[test]
fn terminal_statuses_have_no_way_out_and_are_never_active() {
    use JobStatus::{Cancelled, Cancelling, Failed, Running, Succeeded, WaitingInput};
    let all = || JobStatus::ALL.iter().copied();
    let terminal: Vec<_> = all().filter(|status| status.is_terminal()).collect();
    assert_eq!(terminal, [Succeeded, Failed, Cancelled]);
    assert!(terminal.iter().all(|status| status.next().is_empty()));
    let active: Vec<_> = all().filter(|status| status.is_active()).collect();
    assert_eq!(active, [Running, WaitingInput, Cancelling]);
}

#[test]
fn sets_started_at_once_on_the_first_run() {
    let running = change(&with_status(JobStatus::Queued), JobStatus::Running, 2_000);
    assert_eq!(running.started_at, Some(2_000));
    let waiting = change(&running, JobStatus::WaitingInput, 3_000);
    let again = change(&waiting, JobStatus::Running, 4_000);
    assert_eq!(again.started_at, Some(2_000));
}

#[test]
fn ends_waiting_for_the_worker_start_with_any_status_change() {
    let waiting = Job {
        progress: JobProgress {
            waiting: true,
            ..JobProgress::INITIAL
        },
        ..with_status(JobStatus::Running)
    };
    for to in [
        JobStatus::Cancelling,
        JobStatus::Succeeded,
        JobStatus::Interrupted,
    ] {
        assert_eq!(change(&waiting, to, 2_000).progress, JobProgress::INITIAL);
    }
}

#[test]
fn increments_attempt_when_an_interrupted_job_is_resumed() {
    let interrupted = with_status(JobStatus::Interrupted);
    assert_eq!(change(&interrupted, JobStatus::Queued, 5_000).attempt, 2);
}

#[test]
fn requires_an_error_to_fail_and_stores_it() {
    let running = with_status(JobStatus::Running);
    assert!(transition_job(&running, JobStatus::Failed, 1, None).is_err());
    let failure = DomainError::new(DomainErrorCode::IoError, "disk");
    let failed = transition_job(&running, JobStatus::Failed, 1, Some(failure.clone()));
    assert_eq!(failed.expect("a failed job").error, Some(failure));
}

#[test]
fn never_resumes_a_job_marked_as_not_resumable_but_lets_it_be_discarded() {
    let reason = "its plan was stored by an older version that cannot be read";
    let interrupted = Job {
        not_resumable: Some(reason.to_owned()),
        ..with_status(JobStatus::Interrupted)
    };
    let resumed = transition_job(&interrupted, JobStatus::Queued, 5, None);
    let refused = format!("This job cannot be resumed: {reason}");
    assert_eq!(message(resumed), Some(refused));
    assert!(transition_job(&interrupted, JobStatus::Cancelled, 5, None).is_ok());
}
