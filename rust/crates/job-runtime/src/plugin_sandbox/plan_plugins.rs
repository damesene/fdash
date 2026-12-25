//! Runs a job with the plugins it needs: its mounts opened and its sandboxes ready.

use std::sync::Arc;

use fdash_adapters::plugins::sandbox::{
    PlanSandboxes, PlanSandboxesOptions, SandboxedPlugin, open_mounts, sandbox_hello,
};
use fdash_adapters::process::SandboxHello;
use fdash_application::ports::BlockingRoots;
use fdash_contracts::{WorkerJobPlan, WorkerPluginCode, WorkerPluginSandbox};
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
    let caller = job.caller.as_ref().map_or_else(
        || {
            let display_name = "owner".to_owned();
            let id = UserId::owner();
            Ok(UserIdentity { id, display_name })
        },
        caller_of,
    );
    let launch = job.sandbox.clone().zip(job.hello.as_ref().map(|hello| {
        sandbox_hello(
            &hello.host_version,
            &hello.api_versions,
            &hello.capabilities,
        )
    }));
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
    let outcome = caller.and_then(|caller| {
        let job = SandboxJob {
            plugins: &job.plugins,
            launch,
            caller,
        };
        with_plugins(job, &paths, roots, context, tools, |mounts, plugins| {
            run(&PlanPluginSupport { mounts, plugins })
        })
    });
    outcome.unwrap_or_else(|error| match error.code {
        DomainErrorCode::Cancelled => ExecutionOutcome::new(ExecutionStatus::Cancelled),
        _ => ExecutionOutcome::failed(error),
    })
}
