//! Runs a plan job: receives the plan and executes it with its plugins.

use std::collections::HashMap;
use std::sync::Arc;

use fdash_application::ports::BlockingRoots;
use fdash_contracts::WorkerJobPlan;
use fdash_core_api::wire::plan_from_dto;
use fdash_domain::{DomainError, JobId, Plan};

use super::PluginJobs;
use super::job_context::JobContext;
use super::write_file_contents::receive_write_file_contents;
use crate::executor::{
    ExecutionInput, ExecutionOutcome, Mounts, PluginOperationRunner, RecordedSteps, execute_plan,
};

/// The plugins a plan needs, ready to be used: the mounts it reads from and its plugin operations.
#[derive(Debug)]
pub struct PlanPluginSupport<'a> {
    pub mounts: &'a Mounts,
    pub plugins: &'a dyn PluginOperationRunner,
}

/// Executes the plan with its plugins.
pub type RunPlan<'a> = &'a dyn Fn(&PlanPluginSupport<'_>) -> ExecutionOutcome;

/// A plan job in the worker: the plan executed with the plugins it needs (mounts it reads from,
/// plugin operations) in sandboxes of this worker.
pub(super) fn run_plan_job(
    job: &WorkerJobPlan,
    recorded_steps: &RecordedSteps,
    roots: &Arc<dyn BlockingRoots>,
    plugins: Option<&dyn PluginJobs>,
    context: &Arc<JobContext>,
) -> ExecutionOutcome {
    let (job_id, plan) = match received(job, context) {
        Ok(received) => received,
        Err(error) => return ExecutionOutcome::failed(error),
    };
    let run = |mounts: &Mounts, plugins: Option<&dyn PluginOperationRunner>| {
        execute_plan(&ExecutionInput {
            job_id: &job_id,
            plan: &plan,
            roots: &**roots,
            recorded_steps,
            continues: job.attempt > 1,
            signal: context.signal(),
            reporter: &**context,
            clock: context.clock(),
            verify_checksum: job.verify_cross_device_move_with_checksum,
            mounts,
            plugins,
        })
    };
    match plugins {
        Some(plugins) if !job.plugins.is_empty() => {
            let run: RunPlan<'_> = &|support| run(support.mounts, Some(support.plugins));
            plugins.run_plan(job, &plan, roots, context, run)
        }
        _ => run(&HashMap::new(), None),
    }
}

fn received(job: &WorkerJobPlan, context: &JobContext) -> Result<(JobId, Plan), DomainError> {
    let contents = receive_write_file_contents(job, &|id| context.take_stream(id))?;
    let plan = plan_from_dto(&job.plan, &contents, &job.file_edits)?;
    Ok((JobId::parse(&job.id)?, plan))
}
