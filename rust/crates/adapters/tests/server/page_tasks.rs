//! The tasks of pages (ADR-0045) in SQLite: the parts of the finished jobs, and what maintenance removes. The
//! jobs in memory have to answer the same.

use fdash_application::ports::{EndedPageTask, FinishedJobFilter, FinishedJobs, JobRepository};
use fdash_application::testing::InMemoryJobRepository;
use fdash_domain::{
    Job, JobId, JobLabel, JobReport, JobResult, JobStatus, JobTask, PlanId, UserId,
    create_plugin_task_job,
};
use fdash_json::Json;

use crate::job_database::{JobDatabase, id, new_job, owned_job};
use crate::run;

fn alice() -> UserId {
    UserId::parse("alice").unwrap()
}

/// A task of `owner` that ended at `at`; `created_at` runs against it, so the order tells which counts.
fn task(id: &str, owner: &str, is_quiet: bool, status: JobStatus, at: i64) -> Job {
    let task = JobTask {
        plugin_id: "shelf".to_owned(),
        task_name: "scan".to_owned(),
        // What an input says about itself does not matter.
        input: Json::parse(r#"{"quiet":true}"#).unwrap(),
        plugin_version: "1.0.0".to_owned(),
        is_quiet,
        device: None,
    };
    let label = JobLabel::Text {
        text: "Scan".into(),
    };
    Job {
        status,
        finished_at: Some(at),
        ..create_plugin_task_job(new_job(id, owner, 1000 - at), task, label)
    }
}

fn page_task(id: &str, status: JobStatus, at: i64) -> Job {
    task(id, "alice", true, status, at)
}

fn with_result(job: Job, plan_id: Option<&str>, has_report: bool) -> Job {
    let result = JobResult {
        plan_id: plan_id.map(|id| PlanId::parse(id).unwrap()),
        report: has_report.then_some(JobReport {
            title: None,
            rows: 1,
        }),
        ..JobResult::default()
    };
    Job {
        result: Some(result),
        ..job
    }
}

fn jobs() -> Vec<Job> {
    use JobStatus::{Cancelled, Failed, Running, Succeeded};
    let copy = |id: &str, at| Job {
        status: Failed,
        finished_at: Some(at),
        ..owned_job(id, "alice", at)
    };
    vec![
        copy("copy-1", 1),
        copy("copy-2", 2),
        task("command", "alice", false, Succeeded, 3),
        page_task("done-1", Succeeded, 11),
        with_result(page_task("done-2", Succeeded, 12), None, false),
        page_task("cancelled", Cancelled, 13),
        page_task("failed", Failed, 14),
        with_result(page_task("plan", Succeeded, 15), Some("plan-1"), false),
        with_result(page_task("report", Succeeded, 16), None, true),
        page_task("running", Running, 17),
        task("of-bob", "bob", true, Succeeded, 18),
        page_task("late", Succeeded, 50),
    ]
}

fn listed(store: &dyn JobRepository, part: FinishedJobs, limit: usize) -> Vec<String> {
    let statuses = vec![
        JobStatus::Succeeded,
        JobStatus::Failed,
        JobStatus::Cancelled,
    ];
    let filter = FinishedJobFilter {
        owner: alice(),
        part,
        statuses,
        limit,
    };
    let jobs = run(store.list_finished(filter)).unwrap();
    jobs.iter().map(|job| job.id.to_string()).collect()
}

fn ended(store: &dyn JobRepository, before: i64) -> Vec<EndedPageTask> {
    let mut ended = run(store.ended_page_tasks(before)).unwrap();
    ended.sort_by(|a, b| a.id.as_str().cmp(b.id.as_str()));
    ended
}

fn ended_task(id: &str, owner: &str, plan_id: Option<&str>) -> EndedPageTask {
    EndedPageTask {
        id: self::id(id),
        owner_id: UserId::parse(owner).unwrap(),
        plan_id: plan_id.map(|id| PlanId::parse(id).unwrap()),
    }
}

#[test]
fn the_tasks_of_pages_are_listed_and_found_apart_from_the_jobs_of_the_user() {
    let db = JobDatabase::new();
    let memory = InMemoryJobRepository::default();
    let stores: [&dyn JobRepository; 2] = [&db.jobs, &memory];
    for store in stores {
        for job in jobs() {
            run(store.save(&job)).unwrap();
        }
        let own = listed(store, FinishedJobs::Own, 10);
        assert_eq!(own, ["command", "copy-2", "copy-1"]);
        let page_tasks = listed(store, FinishedJobs::PageTasks, 10);
        assert_eq!(page_tasks, ["report", "plan", "failed"]);
        let spent = listed(store, FinishedJobs::SpentPageTasks, 10);
        assert_eq!(spent, ["late", "cancelled", "done-2", "done-1"]);
        for part in FinishedJobs::ALL {
            assert_eq!(listed(store, part, 2), listed(store, part, 10)[..2]);
        }
        let of_none = |part| FinishedJobFilter {
            owner: alice(),
            part,
            statuses: Vec::new(),
            limit: 10,
        };
        for part in FinishedJobs::ALL {
            assert_eq!(run(store.list_finished(of_none(part))), Ok(Vec::new()));
        }
        let expected = [
            ended_task("cancelled", "alice", None),
            ended_task("done-1", "alice", None),
            ended_task("done-2", "alice", None),
            ended_task("of-bob", "bob", None),
            ended_task("plan", "alice", Some("plan-1")),
        ];
        assert_eq!(ended(store, 50), expected);
        assert_eq!(ended(store, 12), expected[1..2]);
    }
}

#[test]
fn ended_tasks_of_pages_are_found_by_their_index_without_their_input() {
    let db = JobDatabase::new();
    let done = page_task("done", JobStatus::Succeeded, 1);
    run(db.jobs.save(&done)).unwrap();
    // Neither a task nor a result that cannot be read stops the search, and a save keeps the mark.
    db.execute("UPDATE jobs SET task_json = '{ broken', result_json = '{ broken'");
    let ids = |store: &dyn JobRepository| -> Vec<JobId> {
        ended(store, 2).into_iter().map(|task| task.id).collect()
    };
    assert_eq!(ids(&db.jobs), [id("done")]);
    let read = run(db.jobs.get(&id("done"))).unwrap();
    assert_eq!(read.task, None);
    run(db.jobs.save(&read)).unwrap();
    assert_eq!(ids(&db.jobs), [id("done")]);
}
