//! Plugin code in the jobs of plans and downloads, run in sandbox processes (ADR-0013).

mod call_router;
mod download_job;
mod operation_imports;
mod operation_runner;
mod plan_plugins;

use std::sync::Arc;

use fdash_adapters::plugins::sandbox::{SandboxLog, SandboxRuntime};
use fdash_application::ports::{BlockingRoots, HttpClient, LogLevel, ProcessLauncher};
use fdash_contracts::plugin_runtime::Caller;
use fdash_contracts::{
    WireText, WorkerJobDownload, WorkerJobPlan, WorkerJobPluginTask, WorkerJobTextScan,
    WorkerToSupervisor, WorkerToSupervisorLog, WorkerToSupervisorLogLevel,
    WorkerToSupervisorResult,
};
use fdash_domain::{DomainError, DomainErrorCode, Plan, UserId, UserIdentity, VfsPath};

use self::download_job::run_download_job;
use self::plan_plugins::{run_plan_with_plugins, run_scan_with_plugins};
use crate::executor::{ExecutionOutcome, Mounts};
use crate::plugin_task::run_plugin_task;
use crate::worker_runtime::{JobContext, PluginJobs, RunPlan};

/// Runs the plugin code of jobs in sandbox processes of this worker.
#[derive(Debug)]
pub struct PluginTools {
    pub launcher: Arc<dyn ProcessLauncher>,
    /// Makes the requests of plugin tasks, whose sandboxes have no network.
    pub http: Arc<dyn HttpClient>,
}

impl PluginJobs for PluginTools {
    fn run_task(
        &self,
        job: &WorkerJobPluginTask,
        roots: &Arc<dyn BlockingRoots>,
        context: &Arc<JobContext>,
    ) -> WorkerToSupervisorResult {
        run_plugin_task(job, roots, context, self)
    }

    fn run_download(
        &self,
        job: &WorkerJobDownload,
        roots: &Arc<dyn BlockingRoots>,
        context: &Arc<JobContext>,
    ) -> ExecutionOutcome {
        run_download_job(job, roots, context, self)
    }

    fn run_plan(
        &self,
        job: &WorkerJobPlan,
        plan: &Plan,
        roots: &Arc<dyn BlockingRoots>,
        context: &Arc<JobContext>,
        run: RunPlan<'_>,
    ) -> ExecutionOutcome {
        run_plan_with_plugins(job, plan, roots, context, self, run)
    }

    fn run_scan(
        &self,
        job: &WorkerJobTextScan,
        file: &VfsPath,
        roots: &Arc<dyn BlockingRoots>,
        context: &Arc<JobContext>,
        run: &dyn Fn(&Mounts) -> ExecutionOutcome,
    ) -> ExecutionOutcome {
        run_scan_with_plugins(job, file, roots, context, self, run)
    }
}

pub(crate) fn start_runtime() -> Result<SandboxRuntime, DomainError> {
    SandboxRuntime::start().map_err(|error| {
        let message = "The worker cannot start plugins";
        DomainError::new(DomainErrorCode::IoError, message)
            .with_details([("reason", error.to_string().into())])
    })
}

/// Whom a job acts for.
pub(crate) fn caller_of(caller: &Caller) -> Result<UserIdentity, DomainError> {
    Ok(UserIdentity {
        id: UserId::parse(&caller.user_id.to_string_lossy())?,
        display_name: caller.display_name.to_string_lossy().into_owned(),
    })
}

/// Sends what the plugins of a job log to the job's log.
pub(crate) fn plugin_log(context: &Arc<JobContext>) -> SandboxLog {
    let context = Arc::clone(context);
    Arc::new(move |plugin_id, level, message, fields| {
        let own = (WireText::from("pluginId"), plugin_id.into());
        let line = WorkerToSupervisorLog {
            level: match level {
                LogLevel::Debug => WorkerToSupervisorLogLevel::Debug,
                LogLevel::Info => WorkerToSupervisorLogLevel::Info,
                LogLevel::Warn => WorkerToSupervisorLogLevel::Warn,
                LogLevel::Error => WorkerToSupervisorLogLevel::Error,
            },
            message,
            fields: Some(fields.into_iter().chain([own]).collect()),
        };
        context.outbox().send(&WorkerToSupervisor::Log(line));
    })
}
