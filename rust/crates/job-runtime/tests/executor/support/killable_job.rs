//! Counterpart of `packages/job-runtime/src/test-support/killed-plan.ts`.

use std::collections::{BTreeMap, HashMap};
use std::panic::{AssertUnwindSafe, catch_unwind, resume_unwind};
use std::sync::{Arc, Mutex};

use fdash_application::Question;
use fdash_application::mounts::{RootResolver, RootResolverOptions};
use fdash_application::ports::{
    BlockingRoots, BlockingVfs, Clock, JobRepository as _, ListOptions, RootRegistry,
};
use fdash_application::testing::{FakeArchiveFactory, FixedAccessPolicy, TestCore, TestTasks};
use fdash_application::use_cases::{UseCaseDeps, UseCases};
use fdash_domain::{
    ConflictPolicy, ConflictResolution, DomainError, DomainErrorCode, EntryKind, IntendedStep, Job,
    JobId, JobProgress, JobStatus, JobStep, JobStepStatus, NewJob, Operation, Plan,
    RecordedOutcome, RootId, StepRef, UserId, UserIdentity, VfsPath, create_plan_job,
    is_partial_file_for,
};
use fdash_job_runtime::executor::{
    ConflictAnswer, ExecutionInput, ExecutionOutcome, ExecutionReporter, RecordedSteps,
    execute_plan,
};
use fdash_json::JsonObject;
use tokio::runtime::Builder;

use super::hooked_roots::{HookedRoots, Moment, When};
use super::place::Place;
use super::plan_run::plan_of;

/// Where the worker is killed: around its `at`-th change of a file or folder (from 1).
#[derive(Debug, Clone, Copy)]
pub(crate) struct Kill {
    pub(crate) at: usize,
    pub(crate) when: When,
}

/// A kill before and one after each of `changes`.
pub(crate) fn kills_of(changes: usize) -> impl Iterator<Item = Kill> {
    let kills = |at| [When::Before, When::After].map(|when| Kill { at, when });
    (1..=changes).flat_map(kills)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Retry {
    Started,
    /// The failed job did everything.
    NothingLeft,
    /// The plan cannot start in the middle (a later step needs an earlier one).
    Refused,
}

/// What ends a killed worker's thread.
struct Killed;

/// The disk calls of one worker.
#[derive(Debug, Default)]
struct Worker {
    changes: usize,
    kill: Option<Kill>,
}

fn watch(worker: &Mutex<Worker>, moment: Moment<'_>) {
    if !moment.call.changes_files() {
        return;
    }
    let is_end = {
        let mut worker = worker.lock().unwrap();
        if moment.when == When::Before {
            worker.changes += 1;
        }
        let here = |kill: Kill| kill.at == worker.changes && kill.when == moment.when;
        worker.kill.is_some_and(here)
    };
    if is_end {
        resume_unwind(Box::new(Killed));
    }
}

#[derive(Debug, Clone)]
enum Stored {
    Ended(JobStep),
    Begun(IntendedStep),
}

/// One job over several workers: every worker is killed where it is told, what it left behind is
/// cleaned up as the server does, and the next one gets what the store holds by then. What a worker
/// reported and no answer confirmed is lost with it, the worst case.
#[derive(Debug)]
pub(crate) struct KillableJob {
    roots: Arc<dyn BlockingRoots>,
    registry: Arc<dyn RootRegistry>,
    clock: Arc<dyn Clock>,
    worker: Arc<Mutex<Worker>>,
    id: JobId,
    plan: Arc<Plan>,
    answer: Option<ConflictResolution>,
    stored: BTreeMap<StepRef, Stored>,
}

impl KillableJob {
    pub(crate) fn new(
        place: &dyn Place,
        operations: Vec<Operation>,
        policy: ConflictPolicy,
        answer: Option<ConflictResolution>,
    ) -> Self {
        let worker = Arc::<Mutex<Worker>>::default();
        let watched = Arc::clone(&worker);
        let hook = move |moment: Moment<'_>| {
            watch(&watched, moment);
            Ok(())
        };
        Self {
            roots: Arc::new(HookedRoots::new(place.roots(), hook)),
            registry: place.registry(),
            clock: place.clock(),
            worker,
            id: JobId::parse("job-1").unwrap(),
            plan: Arc::new(plan_of(operations, policy)),
            answer,
            stored: BTreeMap::new(),
        }
    }

    /// Changes the last worker made (or began).
    pub(crate) fn changes(&self) -> usize {
        self.worker.lock().unwrap().changes
    }

    /// Runs one worker; `None` when it was killed.
    pub(crate) fn run(&mut self, kill: Option<Kill>) -> Option<ExecutionOutcome> {
        *self.worker.lock().unwrap() = Worker { changes: 0, kill };
        let ran = catch_unwind(AssertUnwindSafe(|| self.execute()));
        let changes = self.changes();
        self.worker.lock().unwrap().kill = None;
        for id in ["media", "backup"] {
            let vfs = self.roots.provider(&RootId::parse(id).unwrap()).unwrap();
            remove_partials(&*vfs, vfs.root(), &self.id);
        }
        self.worker.lock().unwrap().changes = changes;
        match ran {
            Ok(outcome) => Some(outcome),
            Err(reason) if reason.is::<Killed>() => None,
            Err(reason) => resume_unwind(reason),
        }
    }

    fn execute(&mut self) -> ExecutionOutcome {
        let recorded = self.recorded();
        let reporter = Reporter {
            answer: self.answer,
            stored: Mutex::new(&mut self.stored),
            unconfirmed: Mutex::default(),
        };
        execute_plan(&ExecutionInput {
            job_id: &self.id,
            plan: &self.plan,
            roots: &*self.roots,
            recorded_steps: &recorded,
            signal: &fdash_application::ports::CancelSource::new().signal(),
            reporter: &reporter,
            clock: &*self.clock,
            verify_checksum: true,
            mounts: &HashMap::new(),
            plugins: None,
        })
    }

    fn recorded(&self) -> RecordedSteps {
        let outcome = |stored: &Stored| match stored {
            Stored::Begun(step) => RecordedOutcome::Started {
                target: step.target.clone(),
                intent: step.intent.clone(),
            },
            Stored::Ended(step) if step.status == JobStepStatus::Skipped => {
                RecordedOutcome::Skipped
            }
            Stored::Ended(_) => RecordedOutcome::DONE,
        };
        let steps = self.stored.iter();
        steps
            .map(|(step_ref, stored)| (step_ref.clone(), outcome(stored)))
            .collect()
    }

    /// The user retries the failed job (`RetryJob`): what [`KillableJob::run`] runs from now on is the
    /// new job, with the plan and the records the use case gives it.
    pub(crate) fn retry(&mut self) -> Retry {
        // The roots of the server do their file calls on threads of the runtime.
        let runtime = Builder::new_current_thread().build().unwrap();
        let core = TestCore::new(FixedAccessPolicy::allow());
        let new = NewJob {
            id: self.id.clone(),
            owner_id: UserId::owner(),
            now: 1,
        };
        let failed = Job {
            status: JobStatus::Failed,
            error: Some(DomainError::new(DomainErrorCode::WorkerCrashed, "Killed")),
            ..create_plan_job(new, Arc::clone(&self.plan), None)
        };
        let resolver = RootResolver::new(RootResolverOptions {
            registry: Arc::clone(&self.registry),
            factory: Arc::new(FakeArchiveFactory::new(Arc::clone(&self.clock))),
            clock: Arc::clone(&self.clock),
            tasks: Arc::new(TestTasks::default()),
            idle_grace_ms: 1,
        });
        let use_cases = UseCases::new(UseCaseDeps {
            roots: Arc::clone(&self.registry),
            resolver,
            ..core.deps()
        });
        let retried = runtime.block_on(async {
            core.jobs.save(&failed).await.unwrap();
            for stored in self.stored.values() {
                let saved = match stored {
                    Stored::Ended(step) => {
                        core.jobs
                            .save_steps(&self.id, std::slice::from_ref(step))
                            .await
                    }
                    Stored::Begun(step) => {
                        core.jobs
                            .save_intents(&self.id, std::slice::from_ref(step))
                            .await
                    }
                };
                saved.unwrap();
            }
            use_cases
                .retry_job
                .execute(&UserIdentity::owner(), &self.id)
                .await
        });
        let job = match retried {
            Ok(view) => view.job,
            Err(error) => {
                let has_issues = |details: &JsonObject| details.get("issues").is_some();
                let is_refused = error.code != DomainErrorCode::ValidationError
                    || error.details.as_ref().is_some_and(has_issues);
                return if is_refused {
                    Retry::Refused
                } else {
                    Retry::NothingLeft
                };
            }
        };
        self.id = JobId::parse(&format!("{}-again", self.id)).unwrap();
        self.plan = Arc::clone(&job.plan.expect("a plan"));
        // It gets every step the failed job recorded (`copy_recorded_steps`).
        self.stored.retain(
            |_, stored| !matches!(stored, Stored::Ended(step) if step.status == JobStepStatus::Failed),
        );
        Retry::Started
    }
}

#[derive(Debug)]
struct Reporter<'a> {
    answer: Option<ConflictResolution>,
    stored: Mutex<&'a mut BTreeMap<StepRef, Stored>>,
    unconfirmed: Mutex<Vec<JobStep>>,
}

impl ExecutionReporter for Reporter<'_> {
    fn progress(&self, _: &JobProgress) {}

    fn step_started(&self, _: &StepRef, _: Option<&VfsPath>, _: Option<&VfsPath>) {}

    fn step_done(&self, step: &JobStep) {
        if step.status != JobStepStatus::Failed {
            self.unconfirmed.lock().unwrap().push(step.clone());
        }
    }

    fn steps_intended(&self, steps: &[IntendedStep]) {
        let mut stored = self.stored.lock().unwrap();
        for step in self.unconfirmed.lock().unwrap().drain(..) {
            stored.insert(step.step_ref.clone(), Stored::Ended(step));
        }
        for step in steps {
            stored.insert(step.step_ref.clone(), Stored::Begun(step.clone()));
        }
    }

    fn ask(&self, _: Question) -> Option<ConflictAnswer> {
        let apply_to_all = false;
        self.answer.map(|resolution| ConflictAnswer {
            resolution,
            apply_to_all,
        })
    }

    fn warn(&self, _: &str, _: Option<JsonObject>) {}
}

fn remove_partials(vfs: &dyn BlockingVfs, folder: &VfsPath, job: &JobId) {
    let listed = vfs.list(folder, &ListOptions::default()).unwrap();
    for entry in listed.entries {
        if entry.kind == EntryKind::Directory {
            remove_partials(vfs, &entry.path, job);
        } else if is_partial_file_for(&entry.path, job) {
            vfs.remove(&entry.path, false).unwrap();
        }
    }
}
