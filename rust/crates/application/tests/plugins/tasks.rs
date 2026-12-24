//! Counterpart of `packages/application/src/plugins/plugin-tasks.test.ts`, without the job coordinator
//! that runs the tasks (`task_jobs.rs`).

use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::plugins::{
    ColumnType, MAX_REPORT_ROWS, ManifestOperation, ManifestVfsProvider, PluginAdmin as _,
    PluginFileAccess, PluginPlanDraft, PluginTaskOutput, PluginTaskSupport as _, PluginTasks,
    PluginTasksDeps, ReportCell, ReportColumn, ReportTable,
};
use fdash_application::ports::{
    AccessAction, AccessPolicy, AccessResource, JobRepository as _, PlanStore as _, StepOutput,
};
use fdash_application::testing::{
    FixedAccessPolicy, TestCore, discovered, run, test_manifest, test_path as p,
};
use fdash_domain::{
    ConflictPolicy, DomainError, DomainErrorCode, Job, JobId, JobLabel, JobReport, JobResult,
    JobTask, NewJob, Operation, OutputKind, Plan, PlanId, PlanOrigin, PluginOperation,
    PluginSource, ProviderId, RootId, UserIdentity, create_plan_job, create_plugin_task_job,
};
use fdash_json::Json;

use super::setup::{Plugins, reason_of};

/// Allows everything except reading the root `backup`.
#[derive(Debug)]
struct NoBackup;

#[async_trait]
impl AccessPolicy for NoBackup {
    async fn check(
        &self,
        _: &UserIdentity,
        _: AccessAction,
        resource: AccessResource,
    ) -> Result<(), DomainError> {
        let backup = AccessResource::Root(RootId::parse("backup").unwrap());
        let refused = || DomainError::new(DomainErrorCode::PermissionDenied, "Not yours");
        (resource != backup).then_some(()).ok_or_else(refused)
    }
}

pub(crate) struct Setup {
    pub(crate) core: TestCore,
    pub(crate) plugins: Plugins,
    pub(crate) tasks: PluginTasks,
}

pub(crate) fn setup(fs: PluginFileAccess) -> Setup {
    let core = TestCore::new(FixedAccessPolicy::allow());
    let mut manifest = test_manifest("checksum");
    "2.0.0".clone_into(&mut manifest.version);
    manifest.permissions.fs = fs;
    manifest.permissions.network = vec!["example.org".to_owned()];
    manifest.contributes.vfs_providers = vec![ManifestVfsProvider {
        id: "sums".to_owned(),
        label: "Sums".into(),
        extensions: Vec::new(),
        signatures: Vec::new(),
    }];
    manifest.contributes.operations = vec![ManifestOperation {
        id: "write".to_owned(),
        title: "Write".into(),
        output: OutputKind::File,
        form: None,
        download: None,
    }];
    let plugins = Plugins::new([discovered(manifest, PluginSource::Builtin)]);
    let deps = core.deps();
    let tasks = PluginTasks::new(PluginTasksDeps {
        plugins: plugins.manager.clone(),
        roots: deps.roots,
        resolver: deps.resolver,
        jobs: deps.jobs,
        plans: deps.plans,
        access: Arc::new(NoBackup),
        ids: deps.ids,
        max_write_file_bytes: 1024,
    });
    Setup {
        core,
        plugins,
        tasks,
    }
}

fn new_job() -> NewJob {
    NewJob {
        id: JobId::parse("job-1").unwrap(),
        owner_id: UserIdentity::owner().id,
        now: 0,
    }
}

pub(crate) fn task(plugin_id: &str) -> Job {
    let task = JobTask {
        plugin_id: plugin_id.to_owned(),
        task_name: "hash".to_owned(),
        input: Json::Null,
        plugin_version: "1.0.0".to_owned(),
    };
    let label = JobLabel::Plugin {
        plugin_id: plugin_id.to_owned(),
        title: "Hash".into(),
        command_id: None,
        items: None,
    };
    create_plugin_task_job(new_job(), task, label)
}

pub(crate) fn report(rows: usize) -> ReportTable {
    let name = || ReportCell::Text("a.txt".into());
    ReportTable {
        title: Some("Sizes".into()),
        columns: vec![ReportColumn {
            id: "name".into(),
            title: "Name".into(),
            kind: ColumnType::Text,
        }],
        rows: (0..rows)
            .map(|_| [("name", name())].into_iter().collect())
            .collect(),
    }
}

pub(crate) fn mkdir(path: &str) -> PluginTaskOutput {
    PluginTaskOutput {
        plan: Some(PluginPlanDraft {
            title: "Make".into(),
            operations: vec![Operation::Mkdir { path: p(path) }],
            conflict_policy: ConflictPolicy::Skip,
        }),
        report: None,
    }
}

#[test]
fn gives_the_worker_the_plugin_the_readable_roots_and_the_caller() {
    let Setup { tasks, .. } = setup(PluginFileAccess::Read);
    let launch = run(tasks.prepare(&task("checksum"))).unwrap();
    // The installed version runs, whatever the job was made with (OQ-5).
    assert_eq!(launch.plugin.version, "2.0.0");
    assert_eq!(launch.plugin.server_entry, "server.js");
    assert_eq!(launch.readable_roots, [RootId::parse("media").unwrap()]);
    assert_eq!(launch.network, ["example.org"]);
    assert_eq!(launch.caller.id, UserIdentity::owner().id);
}

#[test]
fn gives_a_plugin_without_the_file_permission_no_roots() {
    let Setup { tasks, .. } = setup(PluginFileAccess::None);
    let launch = run(tasks.prepare(&task("checksum"))).unwrap();
    assert_eq!(launch.readable_roots, []);
}

#[test]
fn refuses_a_task_whose_plugin_is_not_installed_or_not_enabled() {
    let Setup { plugins, tasks, .. } = setup(PluginFileAccess::Read);
    let gone = run(tasks.prepare(&task("gone")));
    assert_eq!(reason_of(&gone).as_deref(), Some("removed"));
    assert_eq!(gone.unwrap_err().code, DomainErrorCode::PluginError);
    run(plugins.manager.disable("checksum")).unwrap();
    let disabled = run(tasks.prepare(&task("checksum"))).unwrap_err();
    assert_eq!(disabled.code, DomainErrorCode::PluginError);
}

#[test]
fn stores_the_report_with_the_job_and_keeps_its_summary() {
    let Setup { core, tasks, .. } = setup(PluginFileAccess::Read);
    let job = task("checksum");
    run(core.jobs.save(&job)).unwrap();
    let output = PluginTaskOutput {
        plan: None,
        report: Some(report(2)),
    };
    let result = run(tasks.complete(&job, output)).unwrap();
    let summary = JobReport {
        title: Some("Sizes".into()),
        rows: 2,
    };
    let expected = JobResult {
        report: Some(summary),
        ..JobResult::default()
    };
    assert_eq!(result, expected);
    assert_eq!(run(core.jobs.report(&job.id)), Ok(report(2)));
}

#[test]
fn refuses_a_report_that_is_too_large_or_has_no_columns() {
    let Setup { tasks, .. } = setup(PluginFileAccess::Read);
    let without_columns = ReportTable {
        columns: Vec::new(),
        ..report(1)
    };
    for report in [report(MAX_REPORT_ROWS + 1), without_columns] {
        let output = PluginTaskOutput {
            plan: None,
            report: Some(report),
        };
        let refused = run(tasks.complete(&task("checksum"), output)).unwrap_err();
        assert_eq!(refused.code, DomainErrorCode::PluginError);
    }
}

#[test]
fn checks_a_plan_like_a_core_plan_and_stores_it_for_the_preview() {
    let Setup { core, tasks, .. } = setup(PluginFileAccess::Read);
    let made = run(tasks.complete(&task("checksum"), mkdir("/media/new")));
    let id = made.unwrap().plan_id.unwrap();
    let owner = UserIdentity::owner().id;
    let stored = run(core.plans.get(&id, &owner)).unwrap();
    assert_eq!(stored.plan.title, "Make");
    let plugin_id = "checksum".to_owned();
    assert_eq!(stored.plan.origin, PlanOrigin::Plugin { plugin_id });
    assert!(stored.plan.requires_confirmation());

    let refused = run(tasks.complete(&task("checksum"), mkdir("/nowhere/x")));
    assert_eq!(refused.unwrap_err().code, DomainErrorCode::NotFound);
}

#[test]
fn tells_that_an_interrupted_task_of_a_removed_plugin_cannot_be_resumed() {
    let Setup { plugins, tasks, .. } = setup(PluginFileAccess::Read);
    run(plugins.manager.disable("checksum")).unwrap();
    assert_eq!(tasks.interrupted_reason(&task("checksum")), None);
    let reason = tasks.interrupted_reason(&task("gone"));
    assert_eq!(reason.as_deref(), Some("The plugin 'gone' was removed"));
}

fn plan_job(operation: Operation) -> Job {
    let plan = Plan {
        id: PlanId::parse("plan-1").unwrap(),
        title: "Plan".into(),
        origin: PlanOrigin::Core,
        operations: vec![operation],
        conflict_policy: ConflictPolicy::Ask,
    };
    create_plan_job(new_job(), Arc::new(plan), None)
}

fn copy(from: &str) -> Operation {
    let (from, to) = (p(from), p("/media/out/a"));
    Operation::Copy { from, to }
}

/// `plan-plugins.ts` has no tests of its own.
#[test]
fn launches_the_plugins_of_a_plans_mounts_and_operations() {
    let Setup { plugins, tasks, .. } = setup(PluginFileAccess::Read);
    let plain = plan_job(copy("/media/docs/a.txt"));
    assert_eq!(run(tasks.prepare_plan(&plain)), Ok(None));

    let write = Operation::Plugin(PluginOperation {
        plugin_id: "checksum".to_owned(),
        operation_id: "write".to_owned(),
        input: Json::Null,
        inputs: vec![p("/media/a.sums//checksum.sums:/a")],
        declared_outputs: vec![p("/media/out/a")],
    });
    for operation in [write.clone(), copy("/media/a.sums//checksum.sums:/a")] {
        let launch = run(tasks.prepare_plan(&plan_job(operation))).unwrap();
        let launch = launch.unwrap();
        assert_eq!(launch.plugins.len(), 1);
        let plugin = &launch.plugins[0];
        assert_eq!(plugin.plugin.plugin_id, "checksum");
        let provider = ProviderId::parse("checksum.sums").unwrap();
        assert_eq!(plugin.providers, [provider]);
        let outputs = [("write".to_owned(), StepOutput::File)];
        assert_eq!(plugin.operation_outputs, outputs);
    }

    run(plugins.manager.disable("checksum")).unwrap();
    for operation in [write, copy("/media/a.sums//checksum.sums:/a")] {
        let refused = run(tasks.prepare_plan(&plan_job(operation)));
        assert_eq!(reason_of(&refused).as_deref(), Some("unavailable"));
    }
}
