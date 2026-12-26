//! Listing, enabling and disabling plugins, and what a disabled one stops.

use std::sync::Arc;

use fdash_application::ports::{AccessAction, AccessResource, JobRepository as _};
use fdash_application::testing::{test_manifest, test_path as p};
use fdash_domain::{
    ConflictPolicy, DomainErrorCode, Job, JobId, JobLabel, JobStatus, JobTask, NewJob, Operation,
    Plan, PlanId, PlanOrigin, PluginOperation, PluginStatus, UserId, create_plan_job,
    create_plugin_task_job,
};
use fdash_json::Json;

use super::plugin_core::{PluginCore, builtin, code};

fn setup() -> PluginCore {
    PluginCore::new([builtin(test_manifest("checksum"))])
}

impl PluginCore {
    fn has(&self, job: Job, status: JobStatus) {
        let jobs = &self.core.jobs;
        self.run(jobs.save(&Job { status, ..job })).unwrap();
    }

    fn cancelled(&self) -> Vec<String> {
        let cancelled = self.core.scheduler.cancelled.all();
        let mut cancelled: Vec<_> = cancelled.iter().map(|id| id.as_str().to_owned()).collect();
        cancelled.sort_unstable();
        cancelled
    }

    fn disable_checksum(&self) {
        let disable = &self.use_cases.disable_plugin;
        self.run(disable.execute(&self.owner, "checksum")).unwrap();
    }
}

fn new_job(id: &str) -> NewJob {
    NewJob {
        id: JobId::parse(id).unwrap(),
        owner_id: UserId::owner(),
        now: 0,
    }
}

#[test]
fn lists_the_plugins_with_no_restart_required_while_nothing_is_pending() {
    let test = setup();
    let listed = test.run(test.use_cases.list_plugins.execute(&test.owner));
    let listed = listed.unwrap();
    assert!(!listed.restart_required);
    let ids: Vec<_> = listed
        .plugins
        .iter()
        .map(|view| view.plugin.id.as_str())
        .collect();
    assert_eq!(ids, ["checksum"]);
}

#[test]
fn stops_the_host_of_a_disabled_plugin_and_does_not_start_an_enabled_one() {
    let test = setup();
    let disable = &test.use_cases.disable_plugin;
    let disabled = test.run(disable.execute(&test.owner, "checksum")).unwrap();
    assert_eq!(disabled.plugin.status, PluginStatus::Disabled);
    let enable = &test.use_cases.enable_plugin;
    let enabled = test.run(enable.execute(&test.owner, "checksum")).unwrap();
    assert_eq!(enabled.plugin.status, PluginStatus::Enabled);
    assert_eq!(test.core.plugin_hosts.stopped.all(), ["checksum"]);
}

#[test]
fn cancels_the_active_tasks_of_a_disabled_plugin_only() {
    let test = setup();
    let tasks = [
        ("queued", "checksum", JobStatus::Queued),
        ("running", "checksum", JobStatus::Running),
        ("done", "checksum", JobStatus::Succeeded),
        ("other", "other", JobStatus::Running),
    ];
    for (id, plugin_id, status) in tasks {
        let task = JobTask {
            plugin_id: plugin_id.to_owned(),
            task_name: "hash".to_owned(),
            input: Json::Null,
            plugin_version: "1.0.0".to_owned(),
            is_quiet: false,
            device: None,
        };
        let label = JobLabel::Text { text: id.into() };
        test.has(create_plugin_task_job(new_job(id), task, label), status);
    }
    test.disable_checksum();
    assert_eq!(test.cancelled(), ["queued", "running"]);
}

#[test]
fn cancels_jobs_that_run_the_plugins_operations_or_read_its_mounts() {
    let test = setup();
    let pack = |plugin_id: &str| {
        Operation::Plugin(PluginOperation {
            plugin_id: plugin_id.to_owned(),
            operation_id: "pack".to_owned(),
            input: Json::Null,
            inputs: vec![p("/media/a.txt")],
            declared_outputs: vec![p("/media/a.zip")],
        })
    };
    let copy = |from: &str| Operation::Copy {
        from: p(from),
        to: p("/media/out/b.txt"),
    };
    let jobs = [
        ("operation", pack("checksum"), JobStatus::Queued),
        ("other-operation", pack("other"), JobStatus::Running),
        (
            "copy-out",
            copy("/media/a.zip//checksum.zip:/inside.txt"),
            JobStatus::Running,
        ),
        ("plain-copy", copy("/media/a.txt"), JobStatus::Running),
    ];
    for (id, operation, status) in jobs {
        let plan = Plan {
            id: PlanId::parse(id).unwrap(),
            title: id.into(),
            origin: PlanOrigin::Core,
            operations: vec![operation],
            conflict_policy: ConflictPolicy::Skip,
        };
        test.has(create_plan_job(new_job(id), Arc::new(plan), None), status);
    }
    test.disable_checksum();
    assert_eq!(test.cancelled(), ["copy-out", "operation"]);
}

#[test]
fn asks_for_manage_and_stops_nothing_for_an_unknown_plugin() {
    let test = setup();
    let disable = &test.use_cases.disable_plugin;
    let missing = test.run(disable.execute(&test.owner, "nope"));
    assert_eq!(code(&missing), Some(DomainErrorCode::NotFound));
    assert!(test.core.plugin_hosts.stopped.is_empty());
    let asked = (
        AccessAction::Manage,
        AccessResource::Plugin("nope".to_owned()),
    );
    assert_eq!(test.core.access.checks.all(), [asked]);
}
