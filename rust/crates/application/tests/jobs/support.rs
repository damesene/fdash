//! What the tests of the coordinator share.

use std::sync::Arc;

use fdash_application::jobs::{JobCoordinator, JobCoordinatorDeps, JobCoordinatorLimits};
use fdash_application::ports::{
    ExitStatus, JobRepository, JobScheduler, WorkerEvent, WorkerExitReason, WorkerResult,
};
use fdash_application::testing::{
    FakeClock, FakeWorker, FakeWorkerPool, InMemoryJobRepository, InMemoryRootRegistry,
    RecordingEventPublisher, RecordingLogger, TestTasks, test_path,
};
use fdash_application::{
    Answer, ConflictQuestion, CoreEvent, JobAnswer, JobQuestion, JobView, Question,
};
use fdash_domain::{
    ConflictPolicy, ConflictResolution, DomainError, DomainErrorCode, Job, JobId, JobStatus,
    JobStep, JobStepStatus, NewJob, Operation, Plan, PlanId, PlanOrigin, StepRef, UserIdentity,
    create_plan_job,
};

pub(crate) const LIMITS: JobCoordinatorLimits = JobCoordinatorLimits {
    max_concurrent: 4,
    max_concurrent_per_root: 2,
    fast_lane_slots: 2,
};
/// One job at a time, and one small one.
pub(crate) const ONE: JobCoordinatorLimits = JobCoordinatorLimits {
    max_concurrent: 1,
    max_concurrent_per_root: 1,
    fast_lane_slots: 1,
};

/// A coordinator with fakes around it.
pub(crate) struct TestJobs {
    pub(crate) store: Arc<InMemoryJobRepository>,
    pub(crate) pool: Arc<FakeWorkerPool>,
    pub(crate) roots: Arc<InMemoryRootRegistry>,
    pub(crate) events: Arc<RecordingEventPublisher>,
    pub(crate) logger: Arc<RecordingLogger>,
    pub(crate) clock: Arc<FakeClock>,
    pub(crate) tasks: TestTasks,
    pub(crate) coordinator: Arc<JobCoordinator>,
}

impl TestJobs {
    pub(crate) fn new(limits: JobCoordinatorLimits) -> Self {
        Self::with(limits, |_| {})
    }

    pub(crate) fn with(
        limits: JobCoordinatorLimits,
        change: impl FnOnce(&mut JobCoordinatorDeps),
    ) -> Self {
        let store = Arc::new(InMemoryJobRepository::default());
        let pool = Arc::new(FakeWorkerPool::default());
        let roots = Arc::new(InMemoryRootRegistry::default());
        let events = Arc::new(RecordingEventPublisher::default());
        let logger = Arc::new(RecordingLogger::default());
        let clock = Arc::new(FakeClock::default());
        let tasks = TestTasks::default();
        let mut deps = JobCoordinatorDeps {
            jobs: store.clone(),
            pool: pool.clone(),
            roots: roots.clone(),
            events: events.clone(),
            clock: clock.clone(),
            logger: logger.clone(),
            tasks: Arc::new(tasks.clone()),
            limits,
            plugin_tasks: None,
        };
        change(&mut deps);
        Self {
            store,
            pool,
            roots,
            events,
            logger,
            clock,
            tasks,
            coordinator: Arc::new(JobCoordinator::new(deps)),
        }
    }

    pub(crate) fn run<T>(&self, future: impl Future<Output = T>) -> T {
        self.tasks.run(future)
    }

    pub(crate) fn submit(&self, jobs: &[&Job]) {
        for job in jobs {
            let submitted = self.run(self.coordinator.submit((*job).clone()));
            submitted.unwrap();
        }
    }

    pub(crate) fn seed(&self, jobs: &[&Job]) {
        for job in jobs {
            self.run(self.store.save(job)).unwrap();
        }
    }

    pub(crate) fn stored(&self, job: &Job) -> Job {
        self.run(self.store.get(&job.id)).unwrap()
    }

    pub(crate) fn status(&self, job: &Job) -> JobStatus {
        self.stored(job).status
    }

    pub(crate) fn live(&self, job: &Job) -> Option<JobView> {
        self.coordinator.live(&job.id)
    }

    pub(crate) fn live_status(&self, job: &Job) -> Option<JobStatus> {
        self.live(job).map(|view| view.job.status)
    }

    pub(crate) fn worker(&self, job: &Job) -> Arc<FakeWorker> {
        self.pool.worker_for(&job.id).unwrap()
    }

    /// The job's worker reports `event`, which is handled.
    pub(crate) fn emit(&self, job: &Job, event: WorkerEvent) {
        self.worker(job).emit(event);
        self.tasks.settle();
    }

    /// The job's worker ends its work and exits.
    pub(crate) fn succeed(&self, job: &Job) {
        self.worker(job).emit(succeeded());
        self.exit(job, WorkerExitReason::Completed, ExitStatus::Code(0));
    }

    pub(crate) fn exit(&self, job: &Job, reason: WorkerExitReason, status: ExitStatus) {
        self.worker(job).exit(reason, status);
        self.tasks.settle();
    }

    /// The statuses published for a job, in order.
    pub(crate) fn published(&self, job: &Job) -> Vec<JobStatus> {
        let events = self.events.events.all().into_iter();
        let statuses = events.filter_map(|event| match event {
            CoreEvent::JobUpdated { job: updated, .. } if updated.id == job.id => {
                Some(updated.status)
            }
            _ => None,
        });
        statuses.collect()
    }

    pub(crate) fn removed(&self) -> Vec<JobId> {
        let removals = self.events.events.all().into_iter();
        let removals = removals.filter_map(|event| match event {
            CoreEvent::JobRemoved { job_id, .. } => Some(job_id),
            _ => None,
        });
        removals.collect()
    }

    pub(crate) fn questions(&self) -> Vec<JobQuestion> {
        let asked = self.events.events.all().into_iter();
        let asked = asked.filter_map(|event| match event {
            CoreEvent::JobQuestion { question, .. } => Some(question),
            _ => None,
        });
        asked.collect()
    }
}

pub(crate) fn job(id: &str, operations: Vec<Operation>) -> Job {
    let plan = Plan {
        id: PlanId::parse(id).unwrap(),
        title: "Test".into(),
        origin: PlanOrigin::Core,
        operations,
        conflict_policy: ConflictPolicy::Ask,
    };
    create_plan_job(new_job(id, 0), Arc::new(plan), None)
}

pub(crate) fn new_job(id: &str, now: i64) -> NewJob {
    NewJob {
        id: JobId::parse(id).unwrap(),
        owner_id: UserIdentity::owner().id,
        now,
    }
}

/// A job that copies inside one root.
pub(crate) fn copy_in(id: &str, root: &str) -> Job {
    job(id, vec![copy(root)])
}

/// A job that copies inside `media`.
pub(crate) fn copying(id: &str) -> Job {
    copy_in(id, "media")
}

pub(crate) fn making_folder(id: &str) -> Job {
    let path = test_path("/media/new");
    job(id, vec![Operation::Mkdir { path }])
}

pub(crate) fn copy(root: &str) -> Operation {
    Operation::Copy {
        from: test_path(&format!("/{root}/a")),
        to: test_path(&format!("/{root}/b")),
    }
}

pub(crate) fn in_status(job: Job, status: JobStatus) -> Job {
    Job { status, ..job }
}

pub(crate) fn succeeded() -> WorkerEvent {
    WorkerEvent::Result(WorkerResult::Succeeded {
        result: None,
        plugin_output: None,
    })
}

pub(crate) fn failed(code: DomainErrorCode, message: &str) -> WorkerEvent {
    WorkerEvent::Result(WorkerResult::Failed {
        result: None,
        error: Some(DomainError::new(code, message)),
    })
}

pub(crate) fn killed() -> ExitStatus {
    ExitStatus::Signal("SIGKILL".to_owned())
}

pub(crate) fn done_step() -> JobStep {
    JobStep {
        seq: 1,
        operation_index: 0,
        step_ref: StepRef::new(0, &[]),
        source: None,
        target: None,
        status: JobStepStatus::Done,
        bytes: 5,
        error_code: None,
        ending: None,
        made: None,
    }
}

pub(crate) fn conflict() -> JobQuestion {
    JobQuestion {
        question_id: "q1".to_owned(),
        about: Question::Conflict(ConflictQuestion {
            source: test_path("/media/a"),
            target: test_path("/media/b"),
            source_size: None,
            target_size: None,
            source_mtime_ms: None,
            target_mtime_ms: None,
        }),
    }
}

pub(crate) fn skip(question_id: &str) -> JobAnswer {
    JobAnswer {
        question_id: question_id.to_owned(),
        answer: Answer::Conflict {
            resolution: ConflictResolution::Skip,
            apply_to_all: true,
        },
    }
}

pub(crate) fn code<T: std::fmt::Debug>(result: Result<T, DomainError>) -> DomainErrorCode {
    result.unwrap_err().code
}
