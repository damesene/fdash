//! One job over several workers, each killed where the test says.

use std::collections::HashMap;
use std::fmt;
use std::panic::{AssertUnwindSafe, catch_unwind, resume_unwind};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

use fdash_application::Question;
use fdash_application::mounts::{RootResolver, RootResolverOptions};
use fdash_application::ports::{
    BlockingRoots, CancelSource, Clock, JobRepository as _, RecordedStepPageRequest,
};
use fdash_application::testing::{
    FakeArchiveFactory, FixedAccessPolicy, InMemoryJobRepository, TestCore, TestTasks,
};
use fdash_application::use_cases::{UseCaseDeps, UseCases};
use fdash_domain::{
    ConflictPolicy, ConflictResolution, DomainError, DomainErrorCode, IntendedStep, Job, JobFolder,
    JobId, JobProgress, JobStatus, JobStep, NewJob, Operation, Plan, StepIntent, StepRef, UserId,
    UserIdentity, VfsPath, create_plan_job,
};
use fdash_job_runtime::executor::{
    ConflictAnswer, ExecutionInput, ExecutionOutcome, ExecutionReporter, RecordedSteps,
    WhenCancelled, execute_plan,
};
use fdash_json::JsonObject;
use tokio::runtime::{Builder, Runtime};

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
    /// The change right before which the user cancels.
    cancel_at: Option<usize>,
    cancel: CancelSource,
    /// Reports of folders together with steps so far, and the one that the server ends in the middle of.
    reports: usize,
    cut_at: Option<usize>,
    /// Requests to store what steps are about to do so far, and the one that is refused.
    requests: usize,
    refused_at: Option<usize>,
}

fn watch(worker: &Mutex<Worker>, moment: Moment<'_>) {
    if !moment.call.changes_files() {
        return;
    }
    let is_end = {
        let mut worker = worker.lock().unwrap();
        if moment.when == When::Before {
            worker.changes += 1;
            if worker.cancel_at == Some(worker.changes) {
                worker.cancel.cancel();
            }
        }
        let here = |kill: Kill| kill.at == worker.changes && kill.when == moment.when;
        worker.kill.is_some_and(here)
    };
    if is_end {
        resume_unwind(Box::new(Killed));
    }
}

/// One job over several workers: every worker is killed where it is told, what it announced and left
/// behind is cleaned up as the server does, and the next one gets what the store holds by then. What a
/// worker reported and no answer confirmed is lost with it, the worst case.
pub(crate) struct KillableJob {
    roots: Arc<dyn BlockingRoots>,
    clock: Arc<dyn Clock>,
    worker: Arc<Mutex<Worker>>,
    id: JobId,
    plan: Arc<Plan>,
    answer: Option<ConflictResolution>,
    attempt: usize,
    /// Holds what the workers recorded.
    jobs: Arc<InMemoryJobRepository>,
    use_cases: UseCases,
    /// The roots of the server do their file calls on its threads.
    runtime: Runtime,
}

impl fmt::Debug for KillableJob {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_tuple("KillableJob")
            .field(&self.id)
            .finish()
    }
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
        let core = TestCore::new(FixedAccessPolicy::allow());
        let resolver = RootResolver::new(RootResolverOptions {
            registry: place.registry(),
            factory: Arc::new(FakeArchiveFactory::new(place.clock())),
            clock: place.clock(),
            tasks: Arc::new(TestTasks::default()),
            idle_grace_ms: 1,
        });
        let use_cases = UseCases::new(UseCaseDeps {
            roots: place.registry(),
            resolver,
            ..core.deps()
        });
        Self {
            roots: Arc::new(HookedRoots::new(place.roots(), hook)),
            clock: place.clock(),
            worker,
            id: JobId::parse("job-1").unwrap(),
            plan: Arc::new(plan_of(operations, policy)),
            answer,
            attempt: 0,
            jobs: core.jobs,
            use_cases,
            runtime: Builder::new_current_thread().build().unwrap(),
        }
    }

    /// Changes the last worker made (or began).
    pub(crate) fn changes(&self) -> usize {
        self.worker.lock().unwrap().changes
    }

    /// Runs one worker; `None` when it was killed.
    pub(crate) fn run(&mut self, kill: Option<Kill>) -> Option<ExecutionOutcome> {
        self.run_cancelled(kill, None)
    }

    /// [`KillableJob::run`] of a job that is cancelled right before the change `cancel_at` (by the user,
    /// or by a server that restarts).
    pub(crate) fn run_cancelled(
        &mut self,
        kill: Option<Kill>,
        cancel_at: Option<usize>,
    ) -> Option<ExecutionOutcome> {
        self.run_as(Worker {
            kill,
            cancel_at,
            ..Worker::default()
        })
    }

    /// [`KillableJob::run`] with a server that ends between the two messages of the `cut_at`-th report (from 1) that
    /// has folders and steps; its worker ends with it.
    pub(crate) fn run_cut(&mut self, cut_at: usize) -> Option<ExecutionOutcome> {
        self.run_as(Worker {
            cut_at: Some(cut_at),
            ..Worker::default()
        })
    }

    /// [`KillableJob::run`] with a server that cannot store the `refused_at`-th request (from 1).
    pub(crate) fn run_refused(&mut self, refused_at: usize) -> Option<ExecutionOutcome> {
        self.run_as(Worker {
            refused_at: Some(refused_at),
            ..Worker::default()
        })
    }

    /// Whether the store takes what the workers are about to do.
    pub(crate) fn store_intents(&self, stores: bool) {
        self.jobs.refuses_intents.store(!stores, Ordering::SeqCst);
    }

    fn run_as(&mut self, worker: Worker) -> Option<ExecutionOutcome> {
        self.attempt += 1;
        *self.worker.lock().unwrap() = worker;
        let partials = Mutex::default();
        let ran = catch_unwind(AssertUnwindSafe(|| self.execute(&partials)));
        self.remove_partials(&partials.into_inner().unwrap());
        match ran {
            Ok(outcome) => Some(outcome),
            Err(reason) if reason.is::<Killed>() => None,
            Err(reason) => resume_unwind(reason),
        }
    }

    fn execute(&self, partials: &Mutex<Vec<VfsPath>>) -> ExecutionOutcome {
        let recorded = self.recorded();
        let cancel = self.worker.lock().unwrap().cancel.clone();
        let reporter = Reporter {
            job: self,
            cancel: &cancel,
            unconfirmed: Mutex::default(),
            folders: Mutex::default(),
            partials,
        };
        let outcome = execute_plan(&ExecutionInput {
            job_id: &self.id,
            plan: &self.plan,
            roots: &*self.roots,
            recorded_steps: &recorded,
            continues: self.attempt > 1,
            signal: &cancel.signal(),
            reporter: &reporter,
            clock: &*self.clock,
            verify_checksum: true,
            mounts: &HashMap::new(),
            plugins: None,
        });
        // A worker that ends by itself still tells everything.
        reporter.arrive();
        outcome
    }

    /// Every ended step, with what it was about to do.
    pub(crate) fn ended_steps(&self) -> Vec<(JobStep, Option<StepIntent>)> {
        self.jobs.ended_steps_of(&self.id)
    }

    /// Steps that no worker reported as ended.
    pub(crate) fn begun_steps(&self) -> Vec<IntendedStep> {
        self.jobs.intents_of(&self.id)
    }

    pub(crate) fn folders(&self) -> Vec<JobFolder> {
        self.jobs.folders_of(&self.id)
    }

    fn recorded(&self) -> RecordedSteps {
        let page = RecordedStepPageRequest {
            whole_operations: false,
            after: None,
            limit: 1_000_000,
        };
        let recorded = self
            .runtime
            .block_on(self.jobs.recorded_steps(&self.id, page));
        let steps = recorded.unwrap().steps.into_iter();
        steps.map(|step| (step.step_ref, step.outcome)).collect()
    }

    /// As the server does when a worker ended: only what was announced, so nothing else may be left.
    fn remove_partials(&self, partials: &[VfsPath]) {
        // The server's own removals are no changes of the worker.
        let changes = self.changes();
        self.worker.lock().unwrap().kill = None;
        for partial in partials {
            let vfs = self.roots.provider(partial.root_id()).unwrap();
            if let Err(error) = vfs.remove(partial, false) {
                assert_eq!(error.code, DomainErrorCode::NotFound);
            }
        }
        self.worker.lock().unwrap().changes = changes;
    }

    /// The user retries the failed job (`RetryJob`): what [`KillableJob::run`] runs from now on is the
    /// new job, with the plan and the records the use case gives it.
    pub(crate) fn retry(&mut self) -> Retry {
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
        let retried = self.runtime.block_on(async {
            self.jobs.save(&failed).await.unwrap();
            let owner = UserIdentity::owner();
            self.use_cases.retry_job.execute(&owner, &self.id).await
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
        self.id = job.id;
        self.plan = job.plan.expect("a plan");
        Retry::Started
    }
}

#[derive(Debug)]
struct Reporter<'a> {
    job: &'a KillableJob,
    cancel: &'a CancelSource,
    unconfirmed: Mutex<Vec<JobStep>>,
    folders: Mutex<Vec<JobFolder>>,
    /// Temporary files the worker announced.
    partials: &'a Mutex<Vec<VfsPath>>,
}

impl Reporter<'_> {
    /// What the worker sent so far reaches the store.
    fn arrive(&self) {
        let steps = std::mem::take(&mut *self.unconfirmed.lock().unwrap());
        let folders = std::mem::take(&mut *self.folders.lock().unwrap());
        let KillableJob {
            runtime, jobs, id, ..
        } = self.job;
        runtime.block_on(jobs.save_folders(id, &folders)).unwrap();
        if !folders.is_empty() && !steps.is_empty() && self.is_cut() {
            resume_unwind(Box::new(Killed));
        }
        runtime.block_on(jobs.save_steps(id, &steps)).unwrap();
    }

    fn is_cut(&self) -> bool {
        let mut worker = self.job.worker.lock().unwrap();
        worker.reports += 1;
        worker.cut_at == Some(worker.reports)
    }

    fn is_refused(&self) -> bool {
        let mut worker = self.job.worker.lock().unwrap();
        worker.requests += 1;
        worker.refused_at == Some(worker.requests)
    }
}

impl ExecutionReporter for Reporter<'_> {
    fn progress(&self, _: &JobProgress) {}

    fn step_started(&self, _: &StepRef, _: Option<&VfsPath>, partial: Option<&VfsPath>) {
        self.partials.lock().unwrap().extend(partial.cloned());
    }

    fn step_done(&self, step: &JobStep) {
        self.unconfirmed.lock().unwrap().push(step.clone());
    }

    fn folder_changed(&self, folder: &JobFolder) {
        self.folders.lock().unwrap().push(folder.clone());
    }

    fn steps_intended(&self, steps: &[IntendedStep], when_cancelled: WhenCancelled) -> bool {
        if when_cancelled == WhenCancelled::GiveUp && self.cancel.signal().is_cancelled() {
            return false;
        }
        self.arrive();
        if self.is_refused() {
            return false;
        }
        let KillableJob {
            runtime, jobs, id, ..
        } = self.job;
        runtime.block_on(jobs.save_intents(id, steps)).is_ok()
    }

    fn ask(&self, _: Question) -> Option<ConflictAnswer> {
        let apply_to_all = false;
        self.job.answer.map(|resolution| ConflictAnswer {
            resolution,
            apply_to_all,
        })
    }

    fn warn(&self, _: &str, _: Option<JsonObject>) {}
}
