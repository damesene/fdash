//! Counterpart of `packages/core-api/src/core/plugin-stop.test.ts`: a plugin that can no longer run is
//! reported from inside a plugin call. Stopping its work needs the turns of the job coordinator and the
//! mounts being opened, which the caller of that call may hold.
//!
//! Nothing here waits for time or for the system, so [`TestTasks::run`] ends a test that hangs.

use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use fdash_application::jobs::{JobCoordinator, JobCoordinatorDeps, JobCoordinatorLimits};
use fdash_application::mounts::{
    PluginMountFactory, PluginMountFactoryDeps, RootResolver, RootResolverOptions,
};
use fdash_application::plugins::{
    CrashPolicy, ManifestVfsProvider, PluginFileAccess, PluginHostCoordinator,
    PluginHostCoordinatorDeps, PluginHostLimits, PluginManager, PluginManagerDeps, PluginPlanDraft,
    PluginShutdownDeps, PluginTaskOutput, PluginTasks, PluginTasksDeps, StoppingPluginDirectory,
};
use fdash_application::ports::{
    ExitStatus, JobRepository as _, JobScheduler as _, PluginGuestCall, PluginHelloAnswer,
    PluginRegistry as _, WorkerEvent, WorkerExitReason, WorkerResult,
};
use fdash_application::testing::{
    FakePluginHostPool, FixedAccessPolicy, InMemoryPluginDiscovery, InMemoryPluginStateRepository,
    TestCore, default_answer, discovered, test_manifest, test_path as p, timed_out,
};
use fdash_application::use_cases::{ListDirectoryOptions, UseCaseDeps, UseCases};
use fdash_application::{CoreEvent, MountsClosedReason};
use fdash_domain::{
    ConflictPolicy, DirectoryListing, DomainError, DomainErrorCode, Job, JobId, JobLabel,
    JobStatus, JobTask, NewJob, Operation, Plan, PlanId, PlanOrigin, PluginSource, PluginStatus,
    UserIdentity, create_plan_job, create_plugin_task_job,
};
use fdash_json::Json;

use super::setup::{offer, reason_of};

const MOUNT: &str = "/media/a.zip//zip.zip:/";
/// Longer than every backoff of the crash policy.
const AFTER_BACKOFF_MS: i64 = 6_000;

/// The services of a core with the plugin `zip`, whose host never answers when a file is opened as a folder.
struct Setup {
    core: TestCore,
    pool: Arc<FakePluginHostPool>,
    resolver: RootResolver,
    coordinator: Arc<JobCoordinator>,
    manager: Arc<PluginManager>,
    use_cases: Arc<UseCases>,
}

type Listed = Result<DirectoryListing, DomainError>;

fn copy_out_of_the_mount() -> Operation {
    Operation::Copy {
        from: p("/media/a.zip//zip.zip:/x.txt"),
        to: p("/media/out/x.txt"),
    }
}

fn new_job(id: &str) -> NewJob {
    NewJob {
        id: JobId::parse(id).unwrap(),
        owner_id: UserIdentity::owner().id,
        now: 0,
    }
}

fn plugins(core: &TestCore) -> Arc<PluginManager> {
    let mut manifest = test_manifest("zip");
    manifest.permissions.fs = PluginFileAccess::Read;
    manifest.contributes.vfs_providers = vec![ManifestVfsProvider {
        id: "zip".to_owned(),
        label: "Zip".into(),
        extensions: vec![".zip".to_owned()],
        signatures: Vec::new(),
    }];
    let package = discovered(manifest, PluginSource::Builtin);
    let manager = PluginManager::new(PluginManagerDeps {
        discovery: Arc::new(InMemoryPluginDiscovery(vec![package])),
        state: Arc::new(InMemoryPluginStateRepository::default()),
        events: core.events.clone(),
        logger: core.logger.clone(),
        offer: offer(&[]),
        packages: None,
        kv: None,
    });
    core.run(manager.load()).unwrap();
    Arc::new(manager)
}

fn silent_hosts() -> Arc<FakePluginHostPool> {
    let pool = FakePluginHostPool::default();
    pool.answer_with(|request| match &request.call {
        PluginGuestCall::OpenMount(_) => Err(timed_out(request)),
        _ => default_answer(request),
    });
    Arc::new(pool)
}

/// Wired as the composition of the server does it.
fn setup() -> Setup {
    let core = TestCore::new(FixedAccessPolicy::allow());
    core.media.seed_file("/a.zip", "zip");
    let deps = core.deps();
    let tasks = Arc::new(core.tasks.clone());
    let manager = plugins(&core);
    let directory = Arc::new(StoppingPluginDirectory::new(
        manager.clone(),
        tasks.clone(),
        core.logger.clone(),
    ));
    let pool = silent_hosts();
    let limit = Duration::from_secs(5);
    let hosts = Arc::new(PluginHostCoordinator::new(PluginHostCoordinatorDeps {
        pool: pool.clone(),
        plugins: directory.clone(),
        clock: core.clock.clone(),
        logger: core.logger.clone(),
        tasks: tasks.clone(),
        offer: offer(&[]),
        limits: PluginHostLimits {
            call_timeout: limit,
            open_timeout: limit,
            render_timeout: limit,
            idle_ms: 60_000,
            crash_policy: CrashPolicy::default(),
            recycle_above_bytes: None,
        },
    }));
    let resolver = RootResolver::new(RootResolverOptions {
        registry: deps.roots.clone(),
        factory: Arc::new(PluginMountFactory::new(PluginMountFactoryDeps {
            plugins: manager.clone(),
            hosts: hosts.clone(),
            roots: deps.roots.clone(),
            caller: UserIdentity::owner(),
            on_source_changed: Arc::new(|_| Box::pin(async {})),
        })),
        clock: core.clock.clone(),
        tasks: tasks.clone(),
        idle_grace_ms: 60_000,
    });
    let plugin_tasks = PluginTasks::new(PluginTasksDeps {
        plugins: manager.clone(),
        roots: deps.roots.clone(),
        resolver: resolver.clone(),
        jobs: deps.jobs.clone(),
        plans: deps.plans.clone(),
        access: deps.access.clone(),
        ids: deps.ids.clone(),
        max_write_file_bytes: 1024,
    });
    let coordinator = Arc::new(JobCoordinator::new(JobCoordinatorDeps {
        jobs: core.jobs.clone(),
        pool: core.workers.clone(),
        roots: deps.roots.clone(),
        events: core.events.clone(),
        clock: core.clock.clone(),
        logger: core.logger.clone(),
        tasks,
        limits: JobCoordinatorLimits {
            max_concurrent: 4,
            max_concurrent_per_root: 4,
            fast_lane_slots: 2,
        },
        plugin_tasks: Some(Arc::new(plugin_tasks)),
    }));
    directory.connect(PluginShutdownDeps {
        jobs: deps.jobs.clone(),
        scheduler: coordinator.clone(),
        plugin_hosts: hosts,
        resolver: resolver.clone(),
        events: core.events.clone(),
        downloads: coordinator.clone(),
    });
    let use_cases = Arc::new(UseCases::new(UseCaseDeps {
        resolver: resolver.clone(),
        ..deps
    }));
    Setup {
        core,
        pool,
        resolver,
        coordinator,
        manager,
        use_cases,
    }
}

impl Setup {
    fn list(&self) -> impl Future<Output = Listed> + Send + 'static {
        let use_cases = Arc::clone(&self.use_cases);
        async move {
            let options = ListDirectoryOptions {
                show_hidden: true,
                ..ListDirectoryOptions::default()
            };
            let list = &use_cases.list_directory;
            list.execute(&UserIdentity::owner(), &p(MOUNT), options)
                .await
        }
    }

    fn status(&self) -> PluginStatus {
        let plugin = self.core.run(self.manager.get("zip")).unwrap();
        plugin.plugin.status
    }

    fn job(&self, id: &str) -> Job {
        let id = JobId::parse(id).unwrap();
        self.core.run(self.core.jobs.get(&id)).unwrap()
    }

    fn refuse_handshake(&self) {
        let hello = Ok(PluginHelloAnswer {
            sdk_version: "0.2.0".to_owned(),
            ..FakePluginHostPool::accepted()
        });
        let answers = &self.pool.hello;
        answers.lock().unwrap().insert("zip".to_owned(), hello);
    }

    /// Two of the three failures that disable the plugin.
    fn fail_twice(&self) {
        for _ in 0..2 {
            assert_timed_out(&self.core.run(self.list()));
            self.core.tasks.settle();
            self.core.clock.advance(AFTER_BACKOFF_MS);
        }
        assert_eq!(self.status(), PluginStatus::Enabled);
    }

    fn start_task(&self) {
        let task = JobTask {
            plugin_id: "zip".to_owned(),
            task_name: "sort".to_owned(),
            input: Json::Null,
            plugin_version: "1.0.0".to_owned(),
        };
        let label = JobLabel::Plugin {
            plugin_id: "zip".to_owned(),
            title: "Sort".into(),
            command_id: None,
            items: None,
        };
        let job = create_plugin_task_job(new_job("task"), task, label);
        self.core.run(self.coordinator.submit(job)).unwrap();
        self.core.tasks.settle();
    }

    /// The task's worker ends with a plan that copies out of the plugin's own mount.
    fn end_task(&self) {
        let id = JobId::parse("task").unwrap();
        let worker = self.core.workers.worker_for(&id).unwrap();
        let plan = PluginPlanDraft {
            title: "Copy".into(),
            operations: vec![copy_out_of_the_mount()],
            conflict_policy: ConflictPolicy::Skip,
        };
        let output = PluginTaskOutput {
            plan: Some(plan),
            report: None,
        };
        worker.emit(WorkerEvent::Result(WorkerResult::Succeeded {
            result: None,
            plugin_output: Some(output),
        }));
        worker.exit(WorkerExitReason::Completed, ExitStatus::Code(0));
        self.core.tasks.settle();
    }

    /// The task has failed for `reason`, and the coordinator still takes requests.
    fn assert_task_failed(&self, reason: &str) {
        let unknown = JobId::parse("unknown").unwrap();
        let answered = self.core.run(self.coordinator.cancel(&unknown));
        assert_eq!(answered.unwrap_err().code, DomainErrorCode::NotFound);
        let job = self.job("task");
        assert_eq!(job.status, JobStatus::Failed);
        let error: Result<(), _> = Err(job.error.unwrap());
        assert_eq!(reason_of(&error).as_deref(), Some(reason));
    }

    fn assert_mount_closed(&self) {
        let events = self.core.events.events.all();
        let closed: Vec<_> = events
            .into_iter()
            .filter(|event| matches!(event, CoreEvent::MountsClosed { .. }))
            .collect();
        let expected = CoreEvent::MountsClosed {
            roots: vec![p(MOUNT)],
            reason: MountsClosedReason::PluginUnavailable,
        };
        assert_eq!(closed, [expected]);
    }
}

fn assert_timed_out(listed: &Listed) {
    assert_eq!(reason_of(listed).as_deref(), Some("timeout"), "{listed:?}");
}

#[test]
fn ends_a_task_whose_plan_needs_the_mount_that_disables_its_plugin() {
    let setup = setup();
    setup.fail_twice();
    setup.start_task();
    setup.end_task();
    setup.assert_task_failed("timeout");
    assert_eq!(setup.status(), PluginStatus::AutoDisabled);
}

#[test]
fn ends_a_task_whose_plan_waits_for_the_same_mount_as_the_listing_that_disables_its_plugin() {
    let setup = setup();
    setup.fail_twice();
    setup.start_task();
    // The listing opens the mount, which waits for the plugin's host; the plan then waits for the same.
    setup.pool.defer_activations.store(true, Ordering::SeqCst);
    let listed = Arc::new(Mutex::new(None));
    let (list, answer) = (setup.list(), Arc::clone(&listed));
    let list = async move { *answer.lock().unwrap() = Some(list.await) };
    fdash_application::ports::TaskSpawner::spawn(&setup.core.tasks, Box::pin(list));
    setup.core.tasks.settle();
    setup.end_task();
    assert_eq!(setup.job("task").status, JobStatus::Running);
    assert!(listed.lock().unwrap().is_none());
    let accepted = FakePluginHostPool::accepted();
    setup.pool.finish_activation(0, Ok(accepted));
    setup.core.tasks.settle();
    let listed = listed.lock().unwrap().take();
    assert_timed_out(&listed.expect("the listing hangs"));
    setup.assert_task_failed("timeout");
    assert_eq!(setup.status(), PluginStatus::AutoDisabled);
}

#[test]
fn ends_a_task_whose_plan_starts_a_plugin_that_the_handshake_refuses() {
    let setup = setup();
    setup.refuse_handshake();
    setup.start_task();
    setup.end_task();
    setup.assert_task_failed("handshake");
    assert_eq!(setup.status(), PluginStatus::Failed);
}

#[test]
fn answers_the_listing_of_a_mount_in_a_tab_that_disables_its_plugin_and_closes_the_mount() {
    let setup = setup();
    setup.fail_twice();
    setup.resolver.set_client_mounts("tab", &[p(MOUNT)]);
    assert_timed_out(&setup.core.run(setup.list()));
    assert_eq!(setup.status(), PluginStatus::AutoDisabled);
    setup.core.tasks.settle();
    setup.assert_mount_closed();
}

#[test]
fn answers_the_listing_of_a_mount_in_a_tab_whose_plugin_the_handshake_refuses() {
    let setup = setup();
    setup.refuse_handshake();
    setup.resolver.set_client_mounts("tab", &[p(MOUNT)]);
    let listed = setup.core.run(setup.list());
    assert_eq!(reason_of(&listed).as_deref(), Some("handshake"));
    assert_eq!(setup.status(), PluginStatus::Failed);
    setup.core.tasks.settle();
    setup.assert_mount_closed();
}

#[test]
fn still_cancels_the_plugins_other_jobs() {
    let setup = setup();
    let plan = Plan {
        id: PlanId::parse("plan").unwrap(),
        title: "Copy".into(),
        origin: PlanOrigin::Core,
        operations: vec![copy_out_of_the_mount()],
        conflict_policy: ConflictPolicy::Skip,
    };
    let job = create_plan_job(new_job("copy"), Arc::new(plan), None);
    setup.core.run(setup.coordinator.submit(job)).unwrap();
    setup.core.tasks.settle();
    setup.fail_twice();
    assert_timed_out(&setup.core.run(setup.list()));
    setup.core.tasks.settle();
    assert_eq!(setup.job("copy").status, JobStatus::Cancelling);
    let worker = setup
        .core
        .workers
        .worker_for(&JobId::parse("copy").unwrap());
    assert_eq!(worker.unwrap().cancel_reasons.all().len(), 1);
}
