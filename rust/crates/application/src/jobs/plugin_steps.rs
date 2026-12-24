//! Counterpart of `packages/application/src/jobs/plugin-task-steps.ts`: what the workers of jobs that
//! run plugin code need.

use std::sync::Arc;

use fdash_domain::{DomainError, DomainErrorCode, DownloadRun, Job, JobKind, JobResult, JobTask};

use super::coordination::Coordination;
use super::job_rules::job_error;
use crate::ports::{DownloadLaunch, PlanPluginsLaunch, PluginTaskLaunch, StepOutput};

impl Coordination {
    /// What a plugin task's worker needs before it starts (OQ-5): its plugin, readable roots and
    /// caller. A task whose plugin changed version since it was started runs from the start with the
    /// new version, which is saved on `job`. Other jobs need nothing.
    pub(super) async fn prepare_plugin_task(
        &self,
        job: &mut Job,
    ) -> Result<Option<PluginTaskLaunch>, DomainError> {
        if job.kind != JobKind::PluginTask {
            return Ok(None);
        }
        let (Some(plugins), Some(task)) = (&self.deps.plugin_tasks, job.task.clone()) else {
            return Err(unsupported("This fdash does not run plugin tasks", job));
        };
        let launch = plugins.prepare(job).await?;
        let version = &launch.plugin.version;
        if *version != task.plugin_version {
            let fields = [
                ("jobId", job.id.as_str().into()),
                ("pluginId", task.plugin_id.as_str().into()),
                ("from", task.plugin_version.as_str().into()),
                ("to", version.as_str().into()),
            ];
            let message = "A plugin task runs with another plugin version";
            self.deps.logger.info(message, fields);
            job.task = Some(Arc::new(JobTask {
                plugin_version: version.clone(),
                ..JobTask::clone(&task)
            }));
            self.save(job).await?;
        }
        Ok(Some(launch))
    }

    /// The plugins a plan job needs in its worker (mounts it reads, plugin operations); without plugin
    /// support the worker refuses such steps itself.
    pub(super) async fn prepare_plan_plugins(
        &self,
        job: &Job,
    ) -> Result<Option<PlanPluginsLaunch>, DomainError> {
        match &self.deps.plugin_tasks {
            Some(plugins) if matches!(job.kind, JobKind::Plan | JobKind::Download) => {
                plugins.prepare_plan(job).await
            }
            _ => Ok(None),
        }
    }

    /// What a download job's worker runs (ADR-0033): the plugins of its plan (`planned`: the job with
    /// its one plugin operation as plan), its operation marked as the download output kind.
    pub(super) async fn prepare_download(
        &self,
        planned: &Job,
        run: DownloadRun,
    ) -> Result<DownloadLaunch, DomainError> {
        let Some(mut plugins) = self.prepare_plan_plugins(planned).await? else {
            let message = "This fdash does not run plugin operations";
            return Err(unsupported(message, planned));
        };
        for plugin in &mut plugins.plugins {
            if plugin.plugin.plugin_id == run.plugin_id {
                let outputs = &mut plugin.operation_outputs;
                outputs.retain(|(operation, _)| *operation != run.operation_id);
                outputs.push((run.operation_id.clone(), StepOutput::Download));
            }
        }
        Ok(DownloadLaunch { run, plugins })
    }
}

/// What the worker reported with what the plugin's output adds.
pub(super) fn with_output(reported: Option<JobResult>, output: JobResult) -> JobResult {
    let reported = reported.unwrap_or_default();
    JobResult {
        plan_id: output.plan_id.or(reported.plan_id),
        report: output.report.or(reported.report),
        items_skipped: output.items_skipped.or(reported.items_skipped),
        warnings: output.warnings.or(reported.warnings),
    }
}

fn unsupported(message: &str, job: &Job) -> DomainError {
    job_error(DomainErrorCode::Unsupported, message, &job.id, [])
}
