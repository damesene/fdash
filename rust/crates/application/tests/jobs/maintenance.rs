//! What the housekeeping removes and what it keeps.

use std::sync::Arc;

use fdash_application::jobs::{Maintenance, MaintenanceReport, SPENT_TASK_MS, UPLOAD_IDLE_MS};
use fdash_application::ports::{
    Clock as _, DownloadScheduler, JobListFilter, JobOwner, JobRepository, LogLevel, PlanStore,
    UploadScheduler,
};
use fdash_application::testing::{InMemoryPlanStore, test_path};
use fdash_domain::{
    ClipboardMode, ConflictPolicy, DomainErrorCode, DownloadRun, EntryName, Job, JobDraft, JobId,
    JobResult, JobStatus, JobTask, Plan, PlanId, PlanOrigin, TransferDraft, UploadConflictPolicy,
    UploadFileSpec, UploadRun, UserIdentity, create_download_job, create_plugin_task_job,
    create_upload_job,
};

use fdash_json::Json;

use super::support::{LIMITS, TestJobs, job, new_job};

const DAY: i64 = 24 * 60 * 60 * 1000;

fn plan(id: &str) -> Arc<Plan> {
    Arc::new(Plan {
        id: PlanId::parse(id).unwrap(),
        title: "Test".into(),
        origin: PlanOrigin::Core,
        operations: Vec::new(),
        conflict_policy: ConflictPolicy::Ask,
    })
}

fn finished(id: &str, status: JobStatus, finished_at: i64) -> Job {
    Job {
        status,
        created_at: 10 * DAY,
        finished_at: Some(finished_at),
        ..job(id, Vec::new())
    }
}

fn unfinished(status: JobStatus) -> Job {
    Job {
        status,
        created_at: 10 * DAY,
        started_at: Some(10 * DAY),
        ..job(&format!("old-{status}"), Vec::new())
    }
}

fn draft(id: &str, created_at: i64) -> Job {
    let transfer = TransferDraft {
        mode: ClipboardMode::Copy,
        sources: Vec::new(),
    };
    Job {
        status: JobStatus::Draft,
        created_at,
        plan: None,
        draft: Some(Arc::new(JobDraft::Transfer(transfer))),
        ..job(id, Vec::new())
    }
}

fn upload(test: &TestJobs, id: &str) {
    let run = UploadRun {
        target: test_path("/media"),
        files: vec![UploadFileSpec {
            path: vec![EntryName::parse("a.txt").unwrap()],
            size: 1,
        }],
        folders: Vec::new(),
        conflict_policy: UploadConflictPolicy::Ask,
    };
    let job = create_upload_job(new_job(id, test.clock.now()), &run).unwrap();
    test.run(test.coordinator.start_upload(job, run)).unwrap();
}

fn download(test: &TestJobs, id: &str) {
    let run = DownloadRun {
        plugin_id: "archive-zip".to_owned(),
        operation_id: "pack".to_owned(),
        sources: vec![test_path("/media/photos")],
        file_name: EntryName::parse("photos.zip").unwrap(),
        mime: "application/zip".to_owned(),
    };
    let job = create_download_job(new_job(id, test.clock.now()), &run).unwrap();
    let created = test.coordinator.create_download(job, run);
    test.run(created).unwrap();
}

/// The code and the reason of a failed job.
fn failure(test: &TestJobs, id: &str) -> (DomainErrorCode, Json) {
    let id = JobId::parse(id).unwrap();
    let job = test.run(test.store.get(&id)).unwrap();
    assert_eq!(job.status, JobStatus::Failed);
    let error = job.error.unwrap();
    let details = error.details.unwrap();
    (error.code, details.get("reason").unwrap().clone())
}

fn maintenance(test: &TestJobs, plans: Arc<InMemoryPlanStore>) -> Maintenance {
    Maintenance {
        plans,
        jobs: test.store.clone(),
        scheduler: test.coordinator.clone(),
        uploads: test.coordinator.clone(),
        downloads: test.coordinator.clone(),
        clock: test.clock.clone(),
        logger: test.logger.clone(),
        job_retention_ms: 30 * DAY,
        draft_expiry_ms: DAY,
    }
}

fn page_task(id: &str, status: JobStatus, is_quiet: bool, finished_at: i64) -> Job {
    let task = JobTask {
        plugin_id: "shelf".to_owned(),
        task_name: "scan".to_owned(),
        input: Json::Null,
        plugin_version: "1.0.0".to_owned(),
        is_quiet,
        device: None,
    };
    let label = job("any", Vec::new()).label;
    Job {
        status,
        finished_at: Some(finished_at),
        ..create_plugin_task_job(new_job(id, finished_at), task, label)
    }
}

/// The task of a page that proposed the plan `plan_id`.
fn proposed(id: &str, plan_id: &str, finished_at: i64) -> Job {
    let result = JobResult {
        plan_id: Some(PlanId::parse(plan_id).unwrap()),
        ..JobResult::default()
    };
    Job {
        result: Some(result),
        ..page_task(id, JobStatus::Succeeded, true, finished_at)
    }
}

fn removed(test: &TestJobs) -> Vec<String> {
    let mut removed: Vec<_> = test.removed().iter().map(ToString::to_string).collect();
    removed.sort_unstable();
    removed
}

#[test]
fn removes_the_ended_tasks_of_pages_and_tells_the_clients() {
    let test = TestJobs::new(LIMITS);
    test.clock.set(100 * DAY);
    let now = test.clock.now();
    let long_ago = now - SPENT_TASK_MS - 1;
    let jobs = [
        page_task("done", JobStatus::Succeeded, true, long_ago),
        page_task("cancelled", JobStatus::Cancelled, true, long_ago),
        page_task("just-done", JobStatus::Succeeded, true, now),
        page_task("failed", JobStatus::Failed, true, long_ago),
        page_task("of-a-command", JobStatus::Succeeded, false, long_ago),
    ];
    test.seed(&jobs.iter().collect::<Vec<_>>());
    let plans = Arc::new(InMemoryPlanStore::new(test.clock.clone()));
    let report = test.run(maintenance(&test, plans).run());
    assert_eq!(report.spent_tasks, 2);
    assert_eq!(removed(&test), ["cancelled", "done"]);
}

#[test]
fn a_task_of_a_page_that_cannot_be_removed_holds_up_no_other() {
    let test = TestJobs::new(LIMITS);
    test.clock.set(100 * DAY);
    let jobs = ["a", "stuck", "z"].map(|id| page_task(id, JobStatus::Succeeded, true, DAY));
    test.seed(&jobs.iter().collect::<Vec<_>>());
    test.store
        .refuse_deletes_of(|job| job.id.as_str() == "stuck");
    let plans = Arc::new(InMemoryPlanStore::new(test.clock.clone()));
    let maintenance = Maintenance {
        // The tasks are older than any finished job may be.
        job_retention_ms: 200 * DAY,
        ..maintenance(&test, plans)
    };
    assert_eq!(test.run(maintenance.run()).spent_tasks, 2);
    assert_eq!(removed(&test), ["a", "z"]);
    let logged = test.logger.records.all();
    let failure = logged.iter().find(|record| record.level == LogLevel::Error);
    let failure = failure.unwrap();
    assert_eq!(failure.message, "Cannot remove an ended task of a page");
    assert_eq!(failure.fields.get("jobId"), Some(&"stuck".into()));
}

#[test]
fn a_task_of_a_page_goes_once_nobody_can_open_its_plan() {
    let test = TestJobs::new(LIMITS);
    test.clock.set(100 * DAY);
    let plans = Arc::new(InMemoryPlanStore::new(test.clock.clone()));
    let owner = UserIdentity::owner().id;
    test.run(plans.put(plan("open"), &owner));
    let long_ago = test.clock.now() - SPENT_TASK_MS - 1;
    let jobs = [
        proposed("waits", "open", long_ago),
        proposed("expired", "gone", long_ago),
    ];
    test.seed(&jobs.iter().collect::<Vec<_>>());
    let maintenance = maintenance(&test, plans);
    // Being asked for by the maintenance keeps no plan alive.
    for _ in 0..3 {
        test.run(maintenance.run());
        assert_eq!(removed(&test), ["expired"]);
        test.clock.advance(SPENT_TASK_MS);
    }
    test.clock.advance(1);
    test.run(maintenance.run());
    assert_eq!(removed(&test), ["expired", "waits"]);
}

#[test]
fn removes_what_is_old_fails_what_stalled_and_never_an_unfinished_job() {
    let test = TestJobs::new(LIMITS);
    test.clock.set(100 * DAY);
    let plans = Arc::new(InMemoryPlanStore::new(test.clock.clone()));
    let owner = UserIdentity::owner().id;
    test.run(plans.put(plan("old-plan"), &owner));
    let old = [
        finished("old-succeeded", JobStatus::Succeeded, 10 * DAY),
        finished("old-failed", JobStatus::Failed, 10 * DAY),
        finished("old-cancelled", JobStatus::Cancelled, 10 * DAY),
        draft("old-draft", 10 * DAY),
    ];
    let recent = [
        finished("recent-succeeded", JobStatus::Succeeded, 99 * DAY),
        draft("recent-draft", 100 * DAY),
    ];
    let statuses = [
        JobStatus::Queued,
        JobStatus::Running,
        JobStatus::WaitingInput,
        JobStatus::Cancelling,
        JobStatus::Interrupted,
    ];
    let unfinished = statuses.map(unfinished);
    test.seed(
        &old.iter()
            .chain(&recent)
            .chain(&unfinished)
            .collect::<Vec<_>>(),
    );
    upload(&test, "stalled-upload");
    download(&test, "unclaimed-download");
    // Past the life of a plan too.
    test.clock.advance(UPLOAD_IDLE_MS.max(DAY / 2));
    upload(&test, "fresh-upload");
    download(&test, "fresh-download");
    test.clock.advance(2000);
    test.run(plans.put(plan("fresh-plan"), &owner));
    let maintenance = maintenance(&test, plans.clone());
    let report = MaintenanceReport {
        expired_plans: 1,
        pruned_jobs: 3,
        spent_tasks: 0,
        expired_drafts: 1,
        stalled_uploads: 1,
        unclaimed_downloads: 1,
    };
    assert_eq!(test.run(maintenance.run()), report);
    assert_eq!(
        failure(&test, "unclaimed-download"),
        (DomainErrorCode::DownloadInterrupted, "notFetched".into())
    );
    assert_eq!(
        failure(&test, "stalled-upload"),
        (DomainErrorCode::UploadInterrupted, "stalled".into())
    );
    // Open clients drop the expired draft from their clipboard bar at once.
    assert_eq!(test.removed(), [old[3].id.clone()]);
    let everything = JobListFilter {
        owner: JobOwner::All,
        statuses: None,
        limit: None,
    };
    let left = test.run(test.store.list(everything)).unwrap();
    let mut left: Vec<_> = left.iter().map(|job| job.id.as_str()).collect();
    left.sort_unstable();
    let expected = [
        "fresh-download",
        "fresh-upload",
        "old-cancelling",
        "old-interrupted",
        "old-queued",
        "old-running",
        "old-waitingInput",
        "recent-draft",
        "recent-succeeded",
        "stalled-upload",
        "unclaimed-download",
    ];
    assert_eq!(left, expected);
    let fresh = PlanId::parse("fresh-plan").unwrap();
    assert!(test.run(plans.get(&fresh, &owner)).is_ok());
    let logged = test.logger.records.all();
    assert_eq!(logged[0].message, "Maintenance done");
    assert_eq!(test.run(maintenance.run()), MaintenanceReport::default());
    assert_eq!(test.logger.records.len(), 1);
}

#[test]
fn a_clock_that_is_set_fails_no_upload_and_no_download() {
    let test = TestJobs::new(LIMITS);
    upload(&test, "running-upload");
    download(&test, "waiting-download");
    let maintenance = Maintenance {
        plans: Arc::new(InMemoryPlanStore::new(test.clock.clone())),
        jobs: test.store.clone(),
        scheduler: test.coordinator.clone(),
        uploads: test.coordinator.clone(),
        downloads: test.coordinator.clone(),
        clock: test.clock.clone(),
        logger: test.logger.clone(),
        job_retention_ms: 30 * DAY,
        draft_expiry_ms: DAY,
    };
    // A machine that starts with a wrong clock gets the right time from the network later.
    test.clock.set(test.clock.now() + 100 * DAY);
    assert_eq!(test.run(maintenance.run()), MaintenanceReport::default());
}
