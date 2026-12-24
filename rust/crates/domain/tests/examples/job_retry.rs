//! Counterpart of `job-retry.test.ts`. What a step's ref names is in `tests/properties/steps.rs`.

use std::collections::BTreeSet;
use std::sync::Arc;

use fdash_domain::{
    ConflictPolicy, DomainError, DomainErrorCode, Job, JobLabel, JobStatus, JobTask, Plan,
    PlanOrigin, build_retry_plan, check_retryable, create_plan_job, create_plugin_task_job,
    mark_retried, remaining_plan, retry_conflict_policy,
};
use fdash_json::Json;

use crate::support::{code, copy, delete, job_id, move_to, new_job, plan_id};

fn plan() -> Plan {
    Plan {
        id: plan_id("p1"),
        title: "Copy 2 items".into(),
        origin: PlanOrigin::Core,
        operations: vec![
            move_to("/media/a", "/media/out/a"),
            copy("/media/b", "/media/out/b"),
        ],
        conflict_policy: ConflictPolicy::Rename,
    }
}

fn failed() -> Job {
    let error = DomainError::new(DomainErrorCode::PermissionDenied, "Read-only");
    Job {
        status: JobStatus::Failed,
        error: Some(error),
        ..create_plan_job(new_job("j1", 1), Arc::new(plan()), None)
    }
}

#[test]
fn accepts_only_a_failed_plan_job() {
    assert!(check_retryable(&failed()).is_ok());
    let succeeded = Job {
        status: JobStatus::Succeeded,
        ..failed()
    };
    assert_eq!(
        code(check_retryable(&succeeded)),
        Some(DomainErrorCode::InvalidTransition)
    );
    let task = JobTask {
        plugin_id: "x".to_owned(),
        task_name: "y".to_owned(),
        input: Json::Null,
        plugin_version: "1.0.0".to_owned(),
    };
    let label = JobLabel::Plugin {
        plugin_id: "x".to_owned(),
        command_id: None,
        title: "Task".into(),
        items: None,
    };
    let task = Job {
        status: JobStatus::Failed,
        ..create_plugin_task_job(new_job("t", 1), task, label)
    };
    assert_eq!(
        code(check_retryable(&task)),
        Some(DomainErrorCode::Unsupported)
    );
}

#[test]
fn turns_policies_that_would_act_on_finished_items_again_into_skip() {
    use ConflictPolicy::{Ask, Overwrite, OverwriteIfNewer, Rename, Skip};
    for (policy, retried) in [
        (Ask, Skip),
        (Rename, Skip),
        (Skip, Skip),
        (Overwrite, Overwrite),
        (OverwriteIfNewer, OverwriteIfNewer),
    ] {
        assert_eq!(retry_conflict_policy(policy), retried, "{policy}");
    }
}

#[test]
fn builds_the_whole_plan_under_a_new_id_so_recorded_steps_keep_their_numbers() {
    let expected = Plan {
        id: plan_id("p2"),
        conflict_policy: ConflictPolicy::Skip,
        ..plan()
    };
    assert_eq!(build_retry_plan(&plan(), plan_id("p2")), expected);
}

#[test]
fn knows_what_is_left_to_do() {
    let left = remaining_plan(&plan(), &BTreeSet::from([0])).expect("something is left");
    assert_eq!(left.operations, [copy("/media/b", "/media/out/b")]);
    let nothing = remaining_plan(&plan(), &BTreeSet::from([0, 1]));
    assert_eq!(code(nothing), Some(DomainErrorCode::ValidationError));
}

#[test]
fn needs_no_confirmation_for_what_is_left_once_the_deletes_are_done() {
    let mut deleting = plan();
    deleting.operations.insert(0, delete("/media/c"));
    assert!(deleting.requires_confirmation());
    let left_after = |ended| {
        let left = remaining_plan(&deleting, &BTreeSet::from([ended]));
        left.expect("something is left").requires_confirmation()
    };
    assert!(!left_after(0));
    assert!(left_after(1));
}

#[test]
fn marks_the_failed_job_with_its_retry_once() {
    let marked = mark_retried(&failed(), job_id("j2")).expect("a marked job");
    let expected = Job {
        retried_as: Some(job_id("j2")),
        ..failed()
    };
    assert_eq!(marked, expected);
    let again = mark_retried(&marked, job_id("j3"));
    assert_eq!(code(again), Some(DomainErrorCode::Conflict));
}
