//! Counterpart of `packages/application/src/plugins/plugin-shutdown.test.ts`: a plugin that cannot run
//! any more stops all its work the same way, whether the owner disabled it, its crashes did, or its
//! handshake refused it (brief 8.4, 8.10; M5-6).

use std::sync::Arc;
use std::sync::atomic::Ordering;

use fdash_application::plugins::{PluginShutdownDeps, StoppingPluginDirectory, stop_plugin_work};
use fdash_application::ports::{
    JobRepository as _, LogLevel, PluginHelloAnswer, PluginHostExitReason, PluginRegistry as _,
};
use fdash_application::testing::{
    FakePluginHostPool, FixedAccessPolicy, TestCore, TestTasks, discovered, run, test_manifest,
    test_path as p,
};
use fdash_application::{CoreEvent, MountsClosedReason};
use fdash_domain::{
    ConflictPolicy, Job, JobId, JobLabel, JobStatus, JobTask, NewJob, Operation, Plan, PlanId,
    PlanOrigin, PluginSource, PluginStatus, UserIdentity, create_plan_job, create_plugin_task_job,
};
use fdash_json::Json;

use super::setup::{Hosts, Plugins};

const MOUNT: &str = "/media/a.zip//echo.zip:/";

struct Setup {
    core: TestCore,
    plugins: Plugins,
    hosts: Hosts,
    shutdown: PluginShutdownDeps,
}

fn new_job(id: &str) -> NewJob {
    NewJob {
        id: JobId::parse(id).unwrap(),
        owner_id: UserIdentity::owner().id,
        now: 0,
    }
}

fn copy_from(id: &str, from: &str) -> Job {
    let (from, to) = (p(from), p("/media/out/a"));
    let plan = Plan {
        id: PlanId::parse(id).unwrap(),
        title: id.into(),
        origin: PlanOrigin::Core,
        operations: vec![Operation::Copy { from, to }],
        conflict_policy: ConflictPolicy::Ask,
    };
    create_plan_job(new_job(id), Arc::new(plan), None)
}

/// The plugin `echo` with an open mount, a running task, and a job that reads from its mounts; the job
/// `other` has nothing to do with it.
fn setup() -> Setup {
    let core = TestCore::new(FixedAccessPolicy::allow());
    let deps = core.deps();
    core.media.seed_file("/a.zip", r#"{"/a":"x"}"#);
    core.run(deps.resolver.provider(&p(MOUNT))).unwrap();

    let plugins = Plugins::new([discovered(test_manifest("echo"), PluginSource::Builtin)]);
    let tasks = TestTasks::default();
    let directory = Arc::new(StoppingPluginDirectory::new(
        plugins.manager.clone(),
        Arc::new(tasks.clone()),
        plugins.logger.clone(),
    ));
    let hosts = Hosts::with_tasks(directory.clone(), plugins.logger.clone(), None, tasks);
    let shutdown = PluginShutdownDeps {
        jobs: deps.jobs,
        scheduler: deps.scheduler,
        plugin_hosts: Arc::new(hosts.coordinator.clone()),
        resolver: deps.resolver,
        events: deps.events,
        downloads: deps.downloads,
    };
    directory.connect(shutdown.clone());

    let task = JobTask {
        plugin_id: "echo".to_owned(),
        task_name: "hash".to_owned(),
        input: Json::Null,
        plugin_version: "1.0.0".to_owned(),
    };
    let label = JobLabel::Plugin {
        plugin_id: "echo".to_owned(),
        title: "task".into(),
        command_id: None,
        items: None,
    };
    let jobs = [
        create_plugin_task_job(new_job("task"), task, label),
        copy_from("unpack", "/media/a.zip//echo.zip:/a"),
        copy_from("other", "/media/docs/a.txt"),
    ];
    for job in jobs {
        let status = JobStatus::Running;
        run(core.jobs.save(&Job { status, ..job })).unwrap();
    }
    Setup {
        core,
        plugins,
        hosts,
        shutdown,
    }
}

impl Setup {
    fn status(&self) -> PluginStatus {
        run(self.plugins.manager.get("echo")).unwrap().plugin.status
    }

    fn assert_work_stopped(&self) {
        let mut cancelled = self.core.scheduler.cancelled.all();
        cancelled.sort_by(|a, b| a.as_str().cmp(b.as_str()));
        let expected = ["task", "unpack"].map(|id| JobId::parse(id).unwrap());
        assert_eq!(cancelled, expected);
        let closed = CoreEvent::MountsClosed {
            roots: vec![p(MOUNT)],
            reason: MountsClosedReason::PluginUnavailable,
        };
        assert_eq!(self.core.events.events.all(), [closed]);
        assert!(!self.hosts.pool.is_running("echo"));
    }

    fn refuse_handshake(&self) {
        let hello = Ok(PluginHelloAnswer {
            sdk_version: "0.2.0".to_owned(),
            ..FakePluginHostPool::accepted()
        });
        let answers = &self.hosts.pool.hello;
        answers.lock().unwrap().insert("echo".to_owned(), hello);
    }

    fn crash(&self) {
        let reason = PluginHostExitReason::Crashed;
        self.hosts.pool.crash("echo", reason);
        self.hosts.tasks.settle();
    }
}

#[test]
fn cancels_its_jobs_and_closes_its_mounts_on_request() {
    let setup = setup();
    setup.hosts.run_call().unwrap();
    let stop = stop_plugin_work(&setup.shutdown, "echo");
    setup.hosts.tasks.run(stop).unwrap();
    setup.assert_work_stopped();
}

#[test]
fn cancels_its_jobs_and_closes_its_mounts_after_an_auto_disable() {
    let setup = setup();
    for wait in [1_000, 5_000, 0] {
        setup.hosts.run_call().unwrap();
        setup.crash();
        setup.hosts.clock.advance(wait);
    }
    assert_eq!(setup.status(), PluginStatus::AutoDisabled);
    setup.assert_work_stopped();
}

#[test]
fn cancels_its_jobs_and_closes_its_mounts_when_its_handshake_refuses_it() {
    let setup = setup();
    setup.refuse_handshake();
    // The status is stored when the call answers; the work stops in the background.
    setup.hosts.tasks.run(setup.hosts.call("echo")).unwrap_err();
    assert_eq!(setup.status(), PluginStatus::Failed);
    setup.hosts.tasks.settle();
    setup.assert_work_stopped();
}

#[test]
fn logs_the_plugin_whose_work_could_not_be_stopped() {
    let setup = setup();
    setup.refuse_handshake();
    setup.core.jobs.refuses_lists.store(true, Ordering::SeqCst);
    setup.hosts.run_call().unwrap_err();
    let records = setup.plugins.logger.records.all();
    let mut errors = records
        .iter()
        .filter(|record| record.level == LogLevel::Error && record.message.contains("stop"));
    let error = errors.next().unwrap();
    assert_eq!(error.message, "Could not stop a plugin's work");
    let fields =
        r#"{"pluginId":"echo","error":{"code":"IO_ERROR","message":"The database is closed"}}"#;
    assert_eq!(
        Json::Object(error.fields.clone()),
        Json::parse(fields).unwrap()
    );
    assert!(errors.next().is_none());
    assert!(setup.core.scheduler.cancelled.is_empty());
}

#[test]
fn leaves_everything_running_while_the_plugin_only_backs_off() {
    let setup = setup();
    setup.hosts.run_call().unwrap();
    setup.crash();
    assert!(setup.core.scheduler.cancelled.is_empty());
    assert!(setup.core.events.events.is_empty());
}
