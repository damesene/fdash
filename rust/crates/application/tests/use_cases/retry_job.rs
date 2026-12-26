//! What the retry of a failed job does again and what it does not.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use fdash_application::JobView;
use fdash_application::ports::{
    JobRepository as _, RecordedStepPageRequest, RenameOptions, VfsProvider as _,
};
use fdash_application::testing::{InMemoryVfs, test_path};
use fdash_domain::{
    ConflictPolicy, DomainError, DomainErrorCode, FolderChange, IntendedStep, Job, JobFolder,
    JobId, JobLabel, JobStatus, JobStep, JobStepStatus, NewJob, Operation, Plan, PlanId,
    PlanOrigin, PluginOperation, RecordedOutcome, RecordedStep, RootId, StepIntent, StepRef,
    UserIdentity, create_plan_job,
};
use fdash_json::Json;
use futures_util::FutureExt as _;
use futures_util::future::join;

use super::support::{Setup, code, guest, job_id, name, root};

/// Long after every item here was made.
const NOW: i64 = 100_000;

const A: &str = "/media/docs/a.txt";
const B: &str = "/media/docs/b.txt";
const C: &str = "/media/docs/c.txt";
const BACKUP_A: &str = "/media/backup/a.txt";
const BACKUP_B: &str = "/media/backup/b.txt";

struct Failed {
    test: Setup,
    media: Arc<InMemoryVfs>,
    job: Job,
}

/// The failed job `job-1` with these operations.
fn failed(operations: Vec<Operation>, conflict_policy: ConflictPolicy) -> Failed {
    let mut media = None;
    let test = Setup::new(|core| {
        let made = root(core, "/media");
        made.seed_file("/docs/a.txt", "a")
            .seed_file("/docs/b.txt", "b")
            .seed_dir("/backup");
        vec![Arc::clone(media.insert(Arc::new(made)))]
    });
    let plan = Plan {
        id: PlanId::parse("job-1").unwrap(),
        title: "Copy".into(),
        origin: PlanOrigin::Core,
        operations,
        conflict_policy,
    };
    let new = NewJob {
        id: job_id("job-1"),
        owner_id: test.owner.id.clone(),
        now: 1,
    };
    let message = "The target is read-only";
    let job = Job {
        status: JobStatus::Failed,
        error: Some(DomainError::new(DomainErrorCode::PermissionDenied, message)),
        ..create_plan_job(new, Arc::new(plan), None)
    };
    test.run(test.core.jobs.save(&job)).unwrap();
    let media = media.unwrap();
    Failed { test, media, job }
}

impl Failed {
    fn retry(&self) -> Result<Job, DomainError> {
        self.retry_as(&self.test.owner)
    }

    fn retry_as(&self, who: &UserIdentity) -> Result<Job, DomainError> {
        let retried = self.test.use_cases.retry_job.execute(who, &self.job.id);
        self.test.run(retried).map(|JobView { job, .. }| job)
    }

    /// The step of the whole operation `index`, about to take `from` to `to`.
    fn intended(&self, index: usize, from: &str, to: &str) -> IntendedStep {
        let source = test_path(from);
        let entry = self.test.run(self.media.stat(&source)).unwrap();
        IntendedStep {
            operation_index: index,
            step_ref: StepRef::new(index, &[]),
            source,
            target: test_path(to),
            intent: StepIntent::new(&entry, None, NOW),
        }
    }

    fn begin(&self, steps: &[IntendedStep]) {
        let saved = self.test.core.jobs.save_intents(&self.job.id, steps);
        self.test.run(saved).unwrap();
    }

    fn end(&self, steps: &[JobStep]) {
        let saved = self.test.core.jobs.save_steps(&self.job.id, steps);
        self.test.run(saved).unwrap();
    }

    fn rename(&self, from: &str, to: &str) {
        let (from, to) = (test_path(from), test_path(to));
        let renamed = self.media.rename(&from, &to, RenameOptions::default());
        self.test.run(renamed).unwrap();
    }

    fn remove(&self, path: &str) {
        let path = test_path(path);
        self.test.run(self.media.remove(&path, false)).unwrap();
    }

    fn steps_of(&self, id: &JobId) -> Vec<RecordedStep> {
        let all = RecordedStepPageRequest {
            whole_operations: false,
            after: None,
            limit: 10,
        };
        let steps = self.test.core.jobs.recorded_steps(id, all);
        self.test.run(steps).unwrap().steps
    }

    fn retried_as(&self) -> Option<String> {
        let job = self.test.stored(&self.job.id).unwrap();
        job.retried_as.map(|id| id.as_str().to_owned())
    }
}

fn copy_a() -> Operation {
    let (from, to) = (test_path(A), test_path(BACKUP_A));
    Operation::Copy { from, to }
}

fn move_a() -> Operation {
    let (from, to) = (test_path(A), test_path(BACKUP_A));
    Operation::Move { from, to }
}

fn move_b() -> Operation {
    let (from, to) = (test_path(B), test_path(BACKUP_B));
    Operation::Move { from, to }
}

/// The end of the whole operation `index`.
fn ended(index: usize, status: JobStepStatus) -> JobStep {
    JobStep {
        seq: u64::try_from(index).unwrap() + 1,
        operation_index: index,
        step_ref: StepRef::new(index, &[]),
        source: None,
        target: None,
        status,
        bytes: 1,
        error_code: None,
        ending: None,
        made: None,
    }
}

fn operations(job: &Job) -> &[Operation] {
    &job.plan.as_ref().unwrap().operations
}

fn policy(job: &Job) -> ConflictPolicy {
    job.plan.as_ref().unwrap().conflict_policy
}

#[test]
fn runs_a_new_job_with_the_plan_and_marks_the_failed_one_once() {
    let failed = failed(vec![copy_a()], ConflictPolicy::Ask);
    let retried = failed.retry().unwrap();
    assert_ne!(retried.id, failed.job.id);
    assert_eq!((retried.status, retried.attempt), (JobStatus::Running, 2));
    assert_eq!(retried.label, failed.job.label);
    assert_eq!(operations(&retried), [copy_a()]);
    assert_eq!(policy(&retried), ConflictPolicy::Ask);
    assert_eq!(failed.test.started(), std::slice::from_ref(&retried.id));
    let old = failed.test.stored(&failed.job.id).unwrap();
    assert_eq!(
        (old.status, &old.error),
        (JobStatus::Failed, &failed.job.error)
    );
    assert_eq!(old.retried_as.as_ref(), Some(&retried.id));
    let mut updated = failed.test.updated().into_iter();
    assert!(updated.any(|job| job.id == failed.job.id));
    // A repeat answers the same retry instead of starting another one.
    assert_eq!(failed.retry().unwrap().id, retried.id);
    assert_eq!(failed.test.started().len(), 1);
}

#[test]
fn does_not_check_operations_that_finished_and_gives_the_retry_their_steps() {
    let failed = failed(vec![move_a(), move_b()], ConflictPolicy::Overwrite);
    failed.end(&[ended(0, JobStepStatus::Done)]);
    failed.remove(A);
    let retried = failed.retry().unwrap();
    assert_eq!(operations(&retried), [move_a(), move_b()]);
    assert_eq!(policy(&retried), ConflictPolicy::Overwrite);
    let steps = failed.steps_of(&retried.id);
    assert_eq!(steps, failed.steps_of(&failed.job.id));
    assert_eq!(steps.len(), 1);
    assert!(retried.keeps_marks);
    assert_eq!(retried.label, failed.job.label);
    assert!(matches!(&retried.label, JobLabel::Move { items, .. } if items.count == 2));
}

/// What an undo of the retry will need of the run before (ADR-0055).
#[test]
fn gives_the_retry_the_marks_and_folders_of_the_run_and_what_it_undoes() {
    let mut failed = failed(vec![move_a(), move_b()], ConflictPolicy::Overwrite);
    failed.job.undoes = Some(job_id("job-0"));
    failed.job.keeps_marks = false;
    let jobs = &failed.test.core.jobs;
    failed.test.run(jobs.save(&failed.job)).unwrap();
    failed.begin(&[failed.intended(0, A, BACKUP_A)]);
    failed.end(&[ended(0, JobStepStatus::Done)]);
    let folder = JobFolder {
        operation_index: 0,
        path: test_path("/media/old"),
        change: FolderChange::Removed,
    };
    let saved = jobs.save_folders(&failed.job.id, std::slice::from_ref(&folder));
    failed.test.run(saved).unwrap();
    failed.remove(A);
    let retried = failed.retry().unwrap();
    assert_eq!(retried.undoes, failed.job.undoes);
    assert!(!retried.keeps_marks, "some of its steps have no marks");
    let steps = jobs.ended_steps_of(&retried.id);
    assert_eq!(steps, jobs.ended_steps_of(&failed.job.id));
    assert!(steps[0].1.is_some());
    assert_eq!(jobs.folders_of(&retried.id), [folder]);
}

#[test]
fn accepts_a_move_the_run_did_without_reporting_it() {
    let failed = failed(vec![move_a(), move_b()], ConflictPolicy::Overwrite);
    failed.begin(&[
        failed.intended(0, A, BACKUP_A),
        failed.intended(1, B, BACKUP_B),
    ]);
    failed.rename(A, BACKUP_A);
    let retried = failed.retry().unwrap();
    assert_eq!(operations(&retried), [move_a(), move_b()]);
}

#[test]
fn does_not_take_a_move_for_done_whose_file_is_lost() {
    let lost = failed(vec![move_a()], ConflictPolicy::Overwrite);
    let intended = lost.intended(0, A, BACKUP_A);
    let identity = intended.intent.source.identity.clone().unwrap();
    lost.begin(&[intended]);
    lost.remove(A);
    lost.media.seed_file("/backup/a.txt", "someone else's");
    assert_eq!(code(lost.retry()), DomainErrorCode::NotFound);
    // Also when it has the number the lost file had.
    lost.media.reuse_identity("/backup/a.txt", &identity);
    assert_eq!(code(lost.retry()), DomainErrorCode::NotFound);
}

#[test]
fn gives_the_retry_what_the_run_recorded_before_its_worker_starts() {
    let failed = failed(vec![move_a(), move_b()], ConflictPolicy::Ask);
    let intended = failed.intended(1, B, BACKUP_B);
    failed.begin(std::slice::from_ref(&intended));
    // The copy was made, but its source could not be removed.
    failed.end(&[
        ended(0, JobStepStatus::Done),
        ended(1, JobStepStatus::Failed),
    ]);
    let retried = failed.retry().unwrap();
    assert_eq!(operations(&retried), [move_a(), move_b()]);
    let workers = failed.test.core.workers.workers.all();
    assert_eq!(workers.len(), 1);
    let page = RecordedStepPageRequest {
        whole_operations: false,
        after: None,
        limit: 10,
    };
    let given = workers.first().unwrap().request.recorded_steps.page(page);
    let given = failed.test.run(given).unwrap();
    assert!(!given.more);
    let started = RecordedOutcome::Started {
        target: intended.target,
        intent: intended.intent,
    };
    let of = |index, outcome| RecordedStep {
        step_ref: StepRef::new(index, &[]),
        outcome,
    };
    assert_eq!(given.steps, [of(0, RecordedOutcome::DONE), of(1, started)]);
}

#[test]
fn keeps_the_failed_job_and_no_other_when_the_recorded_steps_cannot_be_stored() {
    let failed = failed(vec![move_a()], ConflictPolicy::Ask);
    failed.begin(&[failed.intended(0, A, BACKUP_A)]);
    let refuses = &failed.test.core.jobs.refuses_copies;
    refuses.store(true, Ordering::SeqCst);
    assert_eq!(code(failed.retry()), DomainErrorCode::IoError);
    assert_eq!(failed.test.stored_ids(), ["job-1"]);
    assert_eq!(failed.retried_as(), None);
    assert_eq!(failed.test.started(), []);
}

#[test]
fn answers_one_retry_to_two_requests_at_the_same_moment() {
    let failed = failed(vec![copy_a()], ConflictPolicy::Ask);
    let retry = || {
        let retry_job = &failed.test.use_cases.retry_job;
        retry_job.execute(&failed.test.owner, &failed.job.id)
    };
    let (first, second) = failed.test.run(join(retry(), retry()));
    let first = first.unwrap().job.id;
    assert_eq!(second.unwrap().job.id, first);
    assert_eq!(failed.retried_as().as_deref(), Some(first.as_str()));
    assert_eq!(failed.test.started().len(), 1);
}

#[test]
fn answers_the_retry_of_another_request_that_moved_the_files_meanwhile() {
    let failed = failed(vec![move_a()], ConflictPolicy::Ask);
    let retry_job = failed.test.use_cases.retry_job.clone();
    let (owner, id) = (failed.test.owner.clone(), failed.job.id.clone());
    let media = Arc::clone(&failed.media);
    let other = async move {
        retry_job.execute(&owner, &id).await.unwrap();
        let (from, to) = (test_path(A), test_path(BACKUP_A));
        let moved = media.rename(&from, &to, RenameOptions::default());
        moved.await.unwrap();
    };
    failed.test.core.jobs.before_reading_steps(other.boxed());
    let second = failed.retry().unwrap();
    assert_eq!(failed.retried_as().as_deref(), Some(second.id.as_str()));
    assert_eq!(failed.test.started(), [second.id]);
}

#[test]
fn does_not_check_an_operation_whose_name_was_used_again_by_a_later_one() {
    let rename = |path: &str, new_name| Operation::Rename {
        path: test_path(path),
        new_name: name(new_name),
    };
    let plan = [rename(A, "c.txt"), rename(B, "a.txt"), copy_a()];
    for reported in [true, false] {
        let failed = failed(plan.to_vec(), ConflictPolicy::Overwrite);
        failed.begin(&[failed.intended(0, A, C)]);
        if reported {
            failed.end(&[ended(0, JobStepStatus::Done)]);
        }
        failed.end(&[ended(1, JobStepStatus::Done)]);
        failed.rename(A, C);
        failed.rename(B, A);
        let retried = failed.retry().unwrap();
        assert_eq!(operations(&retried), plan, "reported: {reported}");
    }
}

#[test]
fn refuses_a_plan_whose_sources_are_gone_and_keeps_the_failed_job() {
    let failed = failed(vec![copy_a()], ConflictPolicy::Ask);
    failed.remove(A);
    assert_eq!(code(failed.retry()), DomainErrorCode::NotFound);
    assert_eq!(failed.retried_as(), None);
}

#[test]
fn refuses_a_job_that_did_not_fail_and_that_of_someone_else() {
    let failed = failed(vec![copy_a()], ConflictPolicy::Ask);
    let foreign = failed.retry_as(&guest());
    assert_eq!(code(foreign), DomainErrorCode::NotFound);
    let done = Job {
        status: JobStatus::Succeeded,
        ..failed.job.clone()
    };
    let test = &failed.test;
    test.run(test.core.jobs.save(&done)).unwrap();
    assert_eq!(code(failed.retry()), DomainErrorCode::InvalidTransition);
}

#[test]
fn refuses_a_plugin_plan_whose_plugin_no_longer_offers_the_operation() {
    let operation = Operation::Plugin(PluginOperation {
        plugin_id: "archive-zip".to_owned(),
        operation_id: "unpack".to_owned(),
        input: Json::Null,
        inputs: vec![test_path(A)],
        declared_outputs: vec![test_path("/media/backup")],
    });
    let failed = failed(vec![operation], ConflictPolicy::Ask);
    assert!(failed.retry().is_err());
    assert_eq!(failed.retried_as(), None);
}

#[test]
fn a_retry_waits_for_the_disk_of_the_failed_job() {
    let path = test_path(A);
    let mut failed = failed(vec![Operation::Delete { path }], ConflictPolicy::Ask);
    failed.job.disks = vec![(RootId::parse("media").unwrap(), 1)];
    let test = &failed.test;
    test.run(test.core.jobs.save(&failed.job)).unwrap();
    // The other disk has no such file, so the delete looks done there.
    test.roots.put_disk("media", 2);
    failed.remove(A);
    let refused = failed.retry().unwrap_err();
    assert_eq!(refused.code, DomainErrorCode::IoError);
    let reason = refused.details.as_ref().unwrap().get("reason");
    assert_eq!(reason, Some(&Json::from("otherDisk")));
    assert_eq!(failed.retried_as(), None);
    test.roots.put_disk("media", 1);
    failed.media.seed_file("/docs/a.txt", "a");
    assert_eq!(failed.retry().unwrap().disks, failed.job.disks);
}
