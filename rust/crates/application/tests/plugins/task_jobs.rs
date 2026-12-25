//! Counterpart of `packages/application/src/plugins/plugin-tasks.test.ts`: the tasks as jobs of the
//! coordinator.

use std::sync::Arc;

use fdash_application::jobs::{JobCoordinator, JobCoordinatorDeps, JobCoordinatorLimits};
use fdash_application::plugins::{PluginFileAccess, PluginTaskOutput};
use fdash_application::ports::{
    ExitStatus, JobRepository as _, JobScheduler as _, PlanStore as _, WorkerEvent,
    WorkerExitReason, WorkerResult,
};
use fdash_application::testing::{InMemoryRootRegistry, TestCore};
use fdash_domain::{DomainErrorCode, Job, JobId, JobReport, JobStatus, UserIdentity};

use super::tasks::{Setup, mkdir, report, setup, task};

/// A core whose coordinator runs the tasks of `checksum` 2.0.0.
struct TaskJobs {
    core: TestCore,
    coordinator: JobCoordinator,
}

impl TaskJobs {
    fn new() -> Self {
        let Setup { core, tasks, .. } = setup(PluginFileAccess::Read);
        let coordinator = JobCoordinator::new(JobCoordinatorDeps {
            jobs: core.jobs.clone(),
            pool: core.workers.clone(),
            roots: Arc::new(InMemoryRootRegistry::default()),
            events: core.events.clone(),
            clock: core.clock.clone(),
            logger: core.logger.clone(),
            tasks: Arc::new(core.tasks.clone()),
            limits: JobCoordinatorLimits {
                max_concurrent: 4,
                max_concurrent_per_root: 2,
                fast_lane_slots: 2,
            },
            plugin_tasks: Some(Arc::new(tasks)),
        });
        Self { core, coordinator }
    }

    fn submit(&self, job: Job) {
        self.core.run(self.coordinator.submit(job)).unwrap();
        self.core.tasks.settle();
    }

    fn stored(&self, id: &JobId) -> Job {
        self.core.run(self.core.jobs.get(id)).unwrap()
    }

    /// The job of a task whose plugin answered `output`.
    fn ended_with(&self, output: PluginTaskOutput) -> Job {
        let job = task("checksum");
        let id = job.id.clone();
        self.submit(job);
        let worker = self.core.workers.worker_for(&id).unwrap();
        worker.emit(WorkerEvent::Result(WorkerResult::Succeeded {
            result: None,
            plugin_output: Some(output),
        }));
        worker.exit(WorkerExitReason::Completed, ExitStatus::Code(0));
        self.core.tasks.settle();
        self.stored(&id)
    }
}

#[test]
fn runs_a_task_with_the_installed_version_of_its_plugin_and_records_it_on_the_job() {
    let test = TaskJobs::new();
    let job = task("checksum");
    let id = job.id.clone();
    assert_eq!(job.task.as_ref().unwrap().plugin_version, "1.0.0");
    test.submit(job);
    let request = &test.core.workers.worker_for(&id).unwrap().request;
    let launch = request.plugin_task.as_ref().unwrap();
    assert_eq!(launch.plugin.version, "2.0.0");
    let stored = test.stored(&id);
    assert_eq!(stored.status, JobStatus::Running);
    for job in [&request.job, &stored] {
        assert_eq!(job.task.as_ref().unwrap().plugin_version, "2.0.0");
    }
}

#[test]
fn fails_a_task_whose_plugin_is_not_installed_without_a_worker() {
    let test = TaskJobs::new();
    let job = task("gone");
    let id = job.id.clone();
    test.submit(job);
    assert!(test.core.workers.workers.is_empty());
    let failed = test.stored(&id);
    assert_eq!(failed.status, JobStatus::Failed);
    let error = failed.error.unwrap();
    assert_eq!(error.code, DomainErrorCode::PluginError);
    let details = error.details.unwrap();
    assert_eq!(details.get("reason"), Some(&"removed".into()));
}

#[test]
fn stores_the_report_and_keeps_its_summary_in_the_result() {
    let test = TaskJobs::new();
    let done = test.ended_with(PluginTaskOutput {
        plan: None,
        report: Some(report(2)),
    });
    assert_eq!(done.status, JobStatus::Succeeded);
    let summary = JobReport {
        title: Some("Sizes".into()),
        rows: 2,
    };
    assert_eq!(done.result.unwrap().report, Some(summary));
    let stored = test.core.run(test.core.jobs.report(&done.id));
    assert_eq!(stored, Ok(report(2)));
}

#[test]
fn stores_a_plan_for_the_preview_and_fails_the_job_of_one_the_owner_cannot_use() {
    let test = TaskJobs::new();
    let done = test.ended_with(mkdir("/media/new"));
    assert_eq!(done.status, JobStatus::Succeeded);
    let plan = done.result.unwrap().plan_id.unwrap();
    let owner = UserIdentity::owner().id;
    let stored = test.core.run(test.core.plans.get(&plan, &owner)).unwrap();
    assert_eq!(stored.plan.title, "Make");

    let refused = TaskJobs::new().ended_with(mkdir("/nowhere/x"));
    assert_eq!(refused.status, JobStatus::Failed);
    let plan = refused.result.and_then(|result| result.plan_id);
    assert_eq!(plan, None);
}

#[test]
fn an_interrupted_task_of_a_removed_plugin_is_not_resumable_after_a_restart() {
    let test = TaskJobs::new();
    let ids = ["checksum", "gone"].map(|plugin_id| {
        let id = JobId::parse(&format!("job-{plugin_id}")).unwrap();
        let running = Job {
            id: id.clone(),
            status: JobStatus::Running,
            started_at: Some(1),
            ..task(plugin_id)
        };
        test.core.run(test.core.jobs.save(&running)).unwrap();
        id
    });
    test.core.run(test.coordinator.start()).unwrap();
    test.core.tasks.settle();
    let [kept, lost] = ids.map(|id| test.stored(&id));
    assert_eq!(kept.status, JobStatus::Interrupted);
    assert_eq!(kept.not_resumable, None);
    let reason = lost.not_resumable.unwrap();
    assert_eq!(reason, "The plugin 'gone' was removed");
}
