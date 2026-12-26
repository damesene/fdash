//! Runs a job with the plugins it needs: its mounts opened and its sandboxes ready.

use std::sync::Arc;

use fdash_adapters::plugins::sandbox::{
    PlanSandboxes, PlanSandboxesOptions, SandboxedPlugin, open_mounts, sandbox_hello,
};
use fdash_adapters::process::SandboxHello;
use fdash_application::ports::BlockingRoots;
use fdash_contracts::plugin_runtime::Caller;
use fdash_contracts::{WorkerJobPlan, WorkerJobTextScan, WorkerPluginCode, WorkerPluginSandbox};
use fdash_domain::{DomainError, DomainErrorCode, Plan, UserId, UserIdentity, VfsPath};

use super::call_router::CallRouter;
use super::operation_runner::OperationRunner;
use super::{PluginTools, caller_of, plugin_log, start_runtime};
use crate::executor::{ExecutionOutcome, ExecutionStatus, Mounts};
use crate::worker_runtime::{JobContext, PlanPluginSupport, RunPlan};

/// What the sandboxes need of a plan or a download job.
#[derive(Debug)]
pub(super) struct SandboxJob<'a> {
    pub(super) plugins: &'a [WorkerPluginCode],
    /// How they start; `None` when the job was not told.
    pub(super) launch: Option<(WorkerPluginSandbox, SandboxHello)>,
    pub(super) caller: UserIdentity,
}

/// Runs `execute` with the plugins of a job: every mounted root that `paths` lie in is opened first
/// through its provider in a sandbox, so a provider that cannot open fails the job before any file is
/// written. Mounts and sandboxes are closed afterwards, whatever the outcome.
pub(super) fn with_plugins<T>(
    job: SandboxJob<'_>,
    paths: &[VfsPath],
    roots: &Arc<dyn BlockingRoots>,
    context: &Arc<JobContext>,
    tools: &PluginTools,
    execute: impl FnOnce(&Mounts, &OperationRunner<'_>) -> T,
) -> Result<T, DomainError> {
    let runtime = start_runtime()?;
    let (plugins, routers) = job
        .plugins
        .iter()
        .map(|code| {
            let router = Arc::new(CallRouter::default());
            let imports = Arc::clone(&router) as _;
            let code = code.clone();
            let id = code.id.clone();
            (SandboxedPlugin { code, imports }, (id, router))
        })
        .unzip();
    let sandboxes = Arc::new(PlanSandboxes::new(PlanSandboxesOptions {
        launcher: Arc::clone(&tools.launcher),
        plugins,
        launch: job.launch,
        signal: context.signal().clone(),
        log: plugin_log(context),
    }));
    let opening = open_mounts(paths, Arc::clone(roots), &sandboxes, job.caller.clone());
    let outcome = runtime.block_on(opening).map(|mounts| {
        let runner = OperationRunner {
            runtime: &runtime,
            sandboxes: &sandboxes,
            routers,
            caller: job.caller,
            signal: context.signal().clone(),
        };
        let outcome = execute(&mounts.blocking(&runtime), &runner);
        runtime.block_on(mounts.close());
        outcome
    });
    runtime.block_on(sandboxes.close());
    outcome
}

pub(super) fn run_plan_with_plugins(
    job: &WorkerJobPlan,
    plan: &Plan,
    roots: &Arc<dyn BlockingRoots>,
    context: &Arc<JobContext>,
    tools: &PluginTools,
    run: RunPlan<'_>,
) -> ExecutionOutcome {
    let paths: Vec<VfsPath> = plan
        .operations
        .iter()
        .flat_map(|operation| {
            [
                operation.sources().to_vec(),
                operation.targets().into_owned(),
            ]
        })
        .flatten()
        .collect();
    let hello = job.hello.as_ref();
    let hello = hello.map(|it| sandbox_hello(&it.host_version, &it.api_versions, &it.capabilities));
    let launch = job.sandbox.clone().zip(hello);
    let outcome = caller_or_owner(job.caller.as_ref()).and_then(|caller| {
        let job = SandboxJob {
            plugins: &job.plugins,
            launch,
            caller,
        };
        with_plugins(job, &paths, roots, context, tools, |mounts, plugins| {
            run(&PlanPluginSupport { mounts, plugins })
        })
    });
    outcome.unwrap_or_else(ended_by)
}

pub(super) fn run_scan_with_plugins(
    job: &WorkerJobTextScan,
    file: &VfsPath,
    roots: &Arc<dyn BlockingRoots>,
    context: &Arc<JobContext>,
    tools: &PluginTools,
    run: &dyn Fn(&Mounts) -> ExecutionOutcome,
) -> ExecutionOutcome {
    let hello = job.hello.as_ref();
    let hello = hello.map(|it| sandbox_hello(&it.host_version, &it.api_versions, &it.capabilities));
    let launch = job.sandbox.clone().zip(hello);
    let outcome = caller_or_owner(job.caller.as_ref()).and_then(|caller| {
        let job = SandboxJob {
            plugins: &job.plugins,
            launch,
            caller,
        };
        let paths = std::slice::from_ref(file);
        with_plugins(job, paths, roots, context, tools, |mounts, _| run(mounts))
    });
    outcome.unwrap_or_else(ended_by)
}

fn caller_or_owner(caller: Option<&Caller>) -> Result<UserIdentity, DomainError> {
    let owner = || UserIdentity {
        id: UserId::owner(),
        display_name: "owner".to_owned(),
    };
    caller.map_or_else(|| Ok(owner()), caller_of)
}

/// How a job ends whose plugins could not be started.
fn ended_by(error: DomainError) -> ExecutionOutcome {
    match error.code {
        DomainErrorCode::Cancelled => ExecutionOutcome::new(ExecutionStatus::Cancelled),
        _ => ExecutionOutcome::failed(error),
    }
}
