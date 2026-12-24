//! Counterpart of `clear-finished-jobs.test.ts`.

use std::sync::Arc;

use fdash_application::ports::JobRepository as _;
use fdash_application::testing::{FixedAccessPolicy, TestCore};
use fdash_domain::{JobStatus, UserId, UserIdentity};

use super::jobs::copy_job;
use super::support::{Setup, guest};

fn seed(core: &TestCore, id: &str, status: JobStatus, owner_id: UserId) {
    let job = copy_job(id, status, owner_id, 1);
    core.run(core.jobs.save(&job)).unwrap();
}

fn clear(test: &Setup) -> usize {
    let cleared = test.use_cases.clear_finished_jobs.execute(&test.owner);
    test.run(cleared).unwrap()
}

#[test]
fn removes_the_done_and_cancelled_jobs_of_the_user_and_keeps_every_other_job() {
    let test = Setup::new(|_| Vec::new());
    let owner = || UserIdentity::owner().id;
    seed(&test.core, "done", JobStatus::Succeeded, owner());
    seed(&test.core, "cancelled", JobStatus::Cancelled, owner());
    seed(&test.core, "failed", JobStatus::Failed, owner());
    seed(&test.core, "interrupted", JobStatus::Interrupted, owner());
    seed(&test.core, "queued", JobStatus::Queued, owner());
    seed(&test.core, "draft", JobStatus::Draft, owner());
    seed(&test.core, "guest-done", JobStatus::Succeeded, guest().id);
    assert_eq!(clear(&test), 2);
    let kept = ["draft", "failed", "guest-done", "interrupted", "queued"];
    assert_eq!(test.stored_ids(), kept);
    let removed = test.removed();
    let mut removed: Vec<_> = removed.iter().map(|(id, _)| id.as_str()).collect();
    removed.sort_unstable();
    assert_eq!(removed, ["cancelled", "done"]);
}

#[test]
fn removes_nothing_more_when_repeated() {
    let test = Setup::new(|_| Vec::new());
    seed(
        &test.core,
        "done",
        JobStatus::Succeeded,
        UserIdentity::owner().id,
    );
    assert_eq!((clear(&test), clear(&test)), (1, 0));
}

#[test]
fn leaves_jobs_the_access_policy_refuses() {
    let access = Arc::new(FixedAccessPolicy::deny());
    let test = Setup::with(|_| Vec::new(), |_, deps| deps.access = access.clone());
    seed(
        &test.core,
        "done",
        JobStatus::Succeeded,
        UserIdentity::owner().id,
    );
    assert_eq!(clear(&test), 0);
    assert_eq!(access.checks.len(), 1);
    assert_eq!(test.stored_ids(), ["done"]);
}
