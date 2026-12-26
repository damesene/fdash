//! Showing, cancelling, answering, resuming and removing jobs.

use std::sync::Arc;

use fdash_application::ports::JobRepository as _;
use fdash_application::testing::{InMemoryVfs, TestCore, test_path};
use fdash_application::{Answer, ConflictQuestion, JobAnswer, JobQuestion, JobView, Question};
use fdash_domain::{
    ConflictPolicy, ConflictResolution, DomainErrorCode, Job, JobLabel, JobPhase, JobProgress,
    JobStatus, JobTask, NewJob, Operation, Plan, PlanId, PlanOrigin, UserId, UserIdentity,
    create_plan_job, create_plugin_task_job,
};
use fdash_json::Json;
use futures_util::future::join;

use super::support::{Setup, code, guest, job_id, root};

/// A job that copies `/media/docs/a.txt` to `/media/backup`.
pub(crate) fn copy_job(id: &str, status: JobStatus, owner_id: UserId, now: i64) -> Job {
    let plan = Plan {
        id: PlanId::parse("plan-1").unwrap(),
        title: "Copy".into(),
        origin: PlanOrigin::Core,
        operations: vec![Operation::Copy {
            from: test_path("/media/docs/a.txt"),
            to: test_path("/media/backup/a.txt"),
        }],
        conflict_policy: ConflictPolicy::Ask,
    };
    let id = job_id(id);
    let new = NewJob { id, owner_id, now };
    Job {
        status,
        ..create_plan_job(new, Arc::new(plan), None)
    }
}

/// The root `media` and the read-only root `archive`.
pub(crate) fn roots(core: &TestCore) -> Vec<Arc<InMemoryVfs>> {
    let media = root(core, "/media");
    media
        .seed_file("/docs/a.txt", "a")
        .seed_file("/docs/b.txt", "b")
        .seed_dir("/backup");
    let archive = root(core, "/archive").with_capabilities(|can| can.writable = false);
    vec![Arc::new(media), Arc::new(archive)]
}

/// The use cases on the scheduler that only records.
pub(crate) fn recorded() -> Setup {
    Setup::with(roots, |core, deps| deps.scheduler = core.scheduler.clone())
}

fn seed(test: &Setup, status: JobStatus) -> Job {
    let job = copy_job("job-1", status, UserIdentity::owner().id, 1);
    test.run(test.core.jobs.save(&job)).unwrap();
    job
}

fn conflict() -> JobQuestion {
    JobQuestion {
        question_id: "q1".to_owned(),
        about: Question::Conflict(ConflictQuestion {
            source: test_path("/media/docs/a.txt"),
            target: test_path("/media/backup/a.txt"),
            source_size: None,
            target_size: None,
            source_mtime_ms: None,
            target_mtime_ms: None,
        }),
    }
}

#[test]
fn shows_live_progress_and_the_question_of_a_running_job_and_hides_the_jobs_of_others() {
    let test = recorded();
    let job = seed(&test, JobStatus::Running);
    let progress = JobProgress {
        phase: JobPhase::Working,
        bytes_done: 7,
        items_done: 1,
        ..JobProgress::INITIAL
    };
    let live = JobView {
        job: Job {
            progress,
            ..job.clone()
        },
        question: Some(conflict()),
        held_for_restart: false,
    };
    let mut live_jobs = test.core.scheduler.live_jobs.lock().unwrap();
    live_jobs.insert(job.id.clone(), live.clone());
    drop(live_jobs);
    let (jobs, guest) = (&test.use_cases, guest());
    let shown = test.run(jobs.get_job.execute(&test.owner, &job.id));
    assert_eq!(shown.unwrap(), live);
    let listed = |who| test.run(jobs.list_jobs.execute(who, None)).unwrap().len();
    assert_eq!((listed(&test.owner), listed(&guest)), (1, 0));
    let foreign = test.run(jobs.get_job.execute(&guest, &job.id));
    assert_eq!(code(foreign), DomainErrorCode::NotFound);
}

#[test]
fn cancels_and_answers_through_the_scheduler() {
    let test = recorded();
    let job = seed(&test, JobStatus::Running);
    let (jobs, scheduler) = (&test.use_cases, &test.core.scheduler);
    test.run(jobs.cancel_job.execute(&test.owner, &job.id))
        .unwrap();
    let answer = JobAnswer {
        question_id: "q".to_owned(),
        answer: Answer::Conflict {
            resolution: ConflictResolution::Overwrite,
            apply_to_all: true,
        },
    };
    let answered = jobs
        .answer_job
        .execute(&test.owner, &job.id, answer.clone());
    test.run(answered).unwrap();
    assert_eq!(scheduler.cancelled.all(), std::slice::from_ref(&job.id));
    assert_eq!(scheduler.answers.all(), [(job.id.clone(), answer)]);
    let foreign = test.run(jobs.cancel_job.execute(&guest(), &job.id));
    assert_eq!(code(foreign), DomainErrorCode::NotFound);
    assert_eq!(scheduler.cancelled.len(), 1);
}

#[test]
fn resumes_an_interrupted_job_with_the_next_attempt_unless_it_cannot_be_resumed() {
    let test = Setup::new(roots);
    let job = seed(&test, JobStatus::Interrupted);
    let resume = |who| test.run(test.use_cases.resume_job.execute(who, &job.id));
    let resumed = resume(&test.owner).unwrap().job;
    assert_eq!((resumed.status, resumed.attempt), (JobStatus::Running, 2));
    assert_eq!(test.started(), std::slice::from_ref(&job.id));

    let test = Setup::new(roots);
    let lost = Job {
        not_resumable: Some("stored in an unknown format".to_owned()),
        ..seed(&test, JobStatus::Interrupted)
    };
    test.run(test.core.jobs.save(&lost)).unwrap();
    let resume = |who| test.run(test.use_cases.resume_job.execute(who, &lost.id));
    assert_eq!(
        code(resume(&test.owner)),
        DomainErrorCode::InvalidTransition
    );
    assert_eq!(code(resume(&guest())), DomainErrorCode::NotFound);
}

#[test]
fn removes_finished_and_interrupted_jobs_with_an_event_but_not_active_ones() {
    let discard = |test: &Setup, who: &UserIdentity, job: &Job| {
        test.run(test.use_cases.discard_job.execute(who, &job.id))
    };
    let test = Setup::new(roots);
    let running = seed(&test, JobStatus::Running);
    let active = discard(&test, &test.owner, &running);
    assert_eq!(code(active), DomainErrorCode::InvalidTransition);
    for status in [JobStatus::Interrupted, JobStatus::Succeeded] {
        let test = Setup::new(roots);
        let job = seed(&test, status);
        let foreign = discard(&test, &guest(), &job);
        assert_eq!(code(foreign), DomainErrorCode::NotFound);
        discard(&test, &test.owner, &job).unwrap();
        assert_eq!(code(test.stored(&job.id)), DomainErrorCode::NotFound);
        assert_eq!(test.removed(), [(job.id, test.owner.id.clone())]);
        assert_eq!(test.updated().len(), 0);
    }
}

#[test]
fn never_runs_a_job_removed_while_it_was_being_resumed() {
    let test = Setup::new(roots);
    let job = seed(&test, JobStatus::Interrupted);
    let (discarded, resumed) = test.run(join(
        test.use_cases.discard_job.execute(&test.owner, &job.id),
        test.use_cases.resume_job.execute(&test.owner, &job.id),
    ));
    // Exactly one wins; whichever it is, the stored state matches what the user was told.
    assert_ne!(discarded.is_ok(), resumed.is_ok());
    let stored = test.stored(&job.id).map(|job| job.status).ok();
    let expected = resumed.is_ok().then_some(JobStatus::Running);
    assert_eq!(stored, expected);
    assert_eq!(test.started().len(), usize::from(resumed.is_ok()));
}

#[test]
fn lists_every_unfinished_job_however_many_finished_jobs_are_newer() {
    let test = Setup::new(roots);
    let owner = || test.owner.id.clone();
    let old = copy_job("old-interrupted", JobStatus::Interrupted, owner(), 1);
    test.run(test.core.jobs.save(&old)).unwrap();
    for index in 0..501 {
        let at = 10 + index;
        let done = Job {
            finished_at: Some(at),
            ..copy_job(&format!("done-{index}"), JobStatus::Succeeded, owner(), at)
        };
        test.run(test.core.jobs.save(&done)).unwrap();
    }
    let list = |statuses| {
        let listed = test.use_cases.list_jobs.execute(&test.owner, statuses);
        let listed = test.run(listed).unwrap().into_iter();
        listed.map(|view| view.job.id).collect::<Vec<_>>()
    };
    let listed = list(None);
    assert_eq!(listed.len(), 501);
    assert_eq!(listed.first(), Some(&job_id("done-500")));
    assert_eq!(listed.last(), Some(&old.id));
    assert_eq!(list(Some(&[JobStatus::Interrupted])), [old.id]);
}

/// The task of a plugin's page (ADR-0045), ended at `at`.
fn page_task(id: &str, status: JobStatus, owner_id: UserId, at: i64) -> Job {
    let id = job_id(id);
    let task = JobTask {
        plugin_id: "shelf".to_owned(),
        task_name: "scan".to_owned(),
        input: Json::Null,
        plugin_version: "1.0.0".to_owned(),
        is_quiet: true,
        device: None,
    };
    let label = JobLabel::Text {
        text: "Scan".into(),
    };
    let new = NewJob {
        id,
        owner_id,
        now: at,
    };
    Job {
        status,
        finished_at: Some(at),
        ..create_plugin_task_job(new, task, label)
    }
}

#[test]
fn tasks_of_pages_push_no_job_of_the_user_out_of_the_list() {
    let test = Setup::new(roots);
    let owner = || test.owner.id.clone();
    let save = |job: &Job| test.run(test.core.jobs.save(job)).unwrap();
    save(&Job {
        finished_at: Some(1),
        ..copy_job("own", JobStatus::Failed, owner(), 1)
    });
    for index in 0..600 {
        let at = 10 + index;
        let (spent, failed) = (format!("spent-{index}"), format!("failed-{index}"));
        save(&page_task(&spent, JobStatus::Succeeded, owner(), at));
        save(&page_task(&failed, JobStatus::Failed, owner(), at));
    }
    let list = |statuses| {
        let listed = test.use_cases.list_jobs.execute(&test.owner, statuses);
        let listed = test.run(listed).unwrap().into_iter();
        listed.map(|view| view.job.id).collect::<Vec<_>>()
    };
    // The last 100 that ended of each kind, and the user's own job.
    let listed = list(None);
    assert_eq!(listed.len(), 201);
    for index in [500, 599] {
        for kind in ["spent", "failed"] {
            assert!(listed.contains(&job_id(&format!("{kind}-{index}"))));
        }
    }
    assert_eq!(listed.last(), Some(&job_id("own")));
    let failed = list(Some(&[JobStatus::Failed]));
    assert_eq!((failed.len(), failed.last()), (101, Some(&job_id("own"))));
}
