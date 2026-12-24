//! Counterpart of `retry-job.test.ts`.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use fdash_application::JobView;
use fdash_application::ports::{
    JobRepository as _, RecordedStepPageRequest, RenameOptions, VfsProvider as _,
};
use fdash_application::testing::{InMemoryVfs, test_path};
use fdash_domain::{
    ConflictPolicy, DomainError, DomainErrorCode, IntendedStep, Job, JobLabel, JobStatus, JobStep,
    JobStepStatus, NewJob, Operation, Plan, PlanId, PlanOrigin, PluginOperation, RecordedOutcome,
    StepIntent, StepRef, UserIdentity, create_plan_job,
};
use fdash_json::Json;

use super::support::{Setup, code, guest, job_id, name, root};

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
            intent: StepIntent::new(&entry, None),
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
    assert_eq!((retried.status, retried.attempt), (JobStatus::Running, 1));
    assert_eq!(retried.label, failed.job.label);
    assert_eq!(operations(&retried), [copy_a()]);
    // `Ask` would ask about every item the failed run copied already.
    assert_eq!(policy(&retried), ConflictPolicy::Skip);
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
fn leaves_out_operations_that_removed_their_source_and_finished() {
    let failed = failed(vec![move_a(), move_b()], ConflictPolicy::Overwrite);
    failed.end(&[ended(0, JobStepStatus::Done)]);
    failed.remove(A);
    let retried = failed.retry().unwrap();
    assert_eq!(operations(&retried), [move_b()]);
    assert_eq!(policy(&retried), ConflictPolicy::Overwrite);
    // The retry keeps its failed job's label (two items), so the two read alike in the history.
    assert_eq!(retried.label, failed.job.label);
    assert!(matches!(&retried.label, JobLabel::Move { items, .. } if items.count == 2));
}

#[test]
fn leaves_out_a_move_the_run_did_without_reporting_it() {
    let failed = failed(vec![move_a(), move_b()], ConflictPolicy::Overwrite);
    failed.begin(&[
        failed.intended(0, A, BACKUP_A),
        failed.intended(1, B, BACKUP_B),
    ]);
    failed.rename(A, BACKUP_A);
    assert_eq!(operations(&failed.retry().unwrap()), [move_b()]);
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
fn gives_the_retry_what_the_run_began_before_its_worker_starts() {
    let failed = failed(vec![move_a(), move_b()], ConflictPolicy::Ask);
    let intended = failed.intended(1, B, BACKUP_B);
    failed.begin(std::slice::from_ref(&intended));
    // The copy was made, but its source could not be removed.
    failed.end(&[
        ended(0, JobStepStatus::Done),
        ended(1, JobStepStatus::Failed),
    ]);
    assert_eq!(operations(&failed.retry().unwrap()), [move_b()]);
    let workers = failed.test.core.workers.workers.all();
    assert_eq!(workers.len(), 1);
    let page = RecordedStepPageRequest {
        after: None,
        limit: 10,
    };
    let given = workers.first().unwrap().request.recorded_steps.page(page);
    let given = failed.test.run(given).unwrap();
    assert!(!given.more && given.steps.len() == 1);
    let step = given.steps.first().unwrap();
    assert_eq!(step.step_ref, StepRef::new(0, &[]));
    let started = RecordedOutcome::Started {
        target: intended.target,
        intent: intended.intent,
    };
    assert_eq!(step.outcome, started);
}

#[test]
fn keeps_the_failed_job_and_no_other_when_the_carried_steps_cannot_be_stored() {
    let failed = failed(vec![move_a()], ConflictPolicy::Ask);
    failed.begin(&[failed.intended(0, A, BACKUP_A)]);
    let refuses = &failed.test.core.jobs.refuses_intents;
    refuses.store(true, Ordering::SeqCst);
    assert_eq!(code(failed.retry()), DomainErrorCode::IoError);
    assert_eq!(failed.test.stored_ids(), ["job-1"]);
    assert_eq!(failed.retried_as(), None);
    assert_eq!(failed.test.started(), []);
}

#[test]
fn does_not_repeat_an_operation_whose_name_was_used_again_by_a_later_one() {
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
        assert_eq!(operations(&retried), [copy_a()], "reported: {reported}");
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
