//! What is made of a job before its worker gets it: its roots and what it runs.

use std::collections::HashSet;

use fdash_application::ports::{ManagedProcess, WorkerStartRequest};
use fdash_contracts::{
    self as dto, SupervisorToWorker, SupervisorToWorkerStart, WorkerJob, WorkerJobPlan,
    WorkerRecordedStep, WorkerRoot, WorkerRootProvider,
};
use fdash_core_api::wire::{file_edits_to_dto, plan_to_dto};
use fdash_domain::{DomainError, DomainErrorCode, Job, JobKind, Plan, RootId};

use super::compiled_forms::CompiledForms;
use super::options::WorkerPoolOptions;
use super::plugin_jobs::{download_job, hello, plugin_code, sandbox, task_job, texts};
use super::write_files::WriteFileContents;
use crate::plugins::mapping::to_runtime_caller;

/// The roots a job's worker gets, or why the job cannot run here.
///
/// - A plan job gets those its operations touch.
/// - A plugin task (ADR-0024) gets the roots it may read, never as writable.
/// - A download (ADR-0033) gets the roots of the items it packs, never as writable: it writes nothing.
pub(super) fn roots_of(
    request: &WorkerStartRequest,
    options: &WorkerPoolOptions,
) -> Result<Vec<WorkerRoot>, DomainError> {
    let job = &request.job;
    let plugins = options.plugins.is_some();
    match job.kind {
        JobKind::PluginTask => {
            let task = request.plugin_task.as_ref();
            let task = task.filter(|_| plugins && job.task.is_some());
            let task =
                task.ok_or_else(|| unsupported(job, "This fdash does not run plugin tasks"))?;
            let roots = task.readable_roots.iter();
            let roots = roots.filter_map(|id| options.worker_roots.describe(id));
            Ok(roots.map(read_only).collect())
        }
        JobKind::Download => {
            let download = request.download.as_ref().filter(|download| {
                plugins && !download.run.sources.is_empty() && !download.plugins.plugins.is_empty()
            });
            let download =
                download.ok_or_else(|| unsupported(job, "This fdash does not run downloads"))?;
            let sources = download
                .run
                .sources
                .iter()
                .map(fdash_domain::VfsPath::root_id);
            let roots = described(job, sources, options)?;
            Ok(roots.into_iter().map(read_only).collect())
        }
        _ => {
            let plan = job.plan.as_ref();
            let plan = plan.ok_or_else(|| unsupported(job, "Only plan jobs run in workers yet"))?;
            let mut roots = described(job, touched_roots(plan).iter(), options)?;
            for root in &mut roots {
                let WorkerRootProvider::Local(local) = &mut root.provider;
                let mut disks = job.disks.iter();
                local.disk = disks.find_map(|(id, disk)| (id.as_str() == root.id).then_some(*disk));
            }
            Ok(roots)
        }
    }
}

/// Every configured root a plan reads or writes, in the order it does.
fn touched_roots(plan: &Plan) -> Vec<RootId> {
    let mut seen = HashSet::new();
    let mut touched = Vec::new();
    for operation in &plan.operations {
        for path in operation.sources().iter().chain(&*operation.writes()) {
            if !seen.contains(path.root_id()) {
                seen.insert(path.root_id().clone());
                touched.push(path.root_id().clone());
            }
        }
    }
    touched
}

fn described<'a>(
    job: &Job,
    ids: impl Iterator<Item = &'a RootId>,
    options: &WorkerPoolOptions,
) -> Result<Vec<WorkerRoot>, DomainError> {
    let mut seen = HashSet::new();
    ids.filter(|id| seen.insert(*id))
        .map(|id| {
            options.worker_roots.describe(id).ok_or_else(|| {
                DomainError::new(DomainErrorCode::NotFound, format!("Unknown root '{id}'"))
                    .with_details([
                        ("jobId", job.id.as_str().into()),
                        ("rootId", id.as_str().into()),
                    ])
            })
        })
        .collect()
}

pub(super) fn read_only(mut root: WorkerRoot) -> WorkerRoot {
    root.capabilities.writable = false;
    root
}

fn unsupported(job: &Job, message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::Unsupported, message)
        .with_details([("jobId", job.id.as_str().into())])
}

/// The job of a plugin task or a download; `None` for a plan job, which needs its recorded steps first.
pub(super) fn plugin_job(
    request: &WorkerStartRequest,
    roots: &[WorkerRoot],
    options: &WorkerPoolOptions,
    compiled: &CompiledForms,
) -> Option<WorkerJob> {
    let job = &request.job;
    let plugins = options.plugins.as_ref()?;
    match job.kind {
        JobKind::PluginTask => {
            let (task, launch) = (job.task.as_ref()?, request.plugin_task.as_ref()?);
            // The roots of the task are never writable, whatever they are to fdash.
            let known = launch.readable_roots.iter();
            let known = known.filter_map(|id| options.worker_roots.describe(id));
            let writable = known.filter(|root| root.capabilities.writable);
            let writable = writable.map(|root| root.id).collect();
            Some(task_job(
                job,
                task,
                launch,
                (roots.to_vec(), writable),
                plugins,
                compiled,
            ))
        }
        JobKind::Download => {
            let launch = request.download.as_ref()?;
            Some(download_job(job, launch, roots.to_vec(), plugins, compiled))
        }
        _ => None,
    }
}

/// The job of a plan with the first page of its recorded steps, and the contents to send after it.
pub(super) fn plan_job(
    request: &WorkerStartRequest,
    plan: &Plan,
    roots: &[WorkerRoot],
    (recorded_steps, more): (Vec<WorkerRecordedStep>, bool),
    options: &WorkerPoolOptions,
    compiled: &CompiledForms,
    process: &dyn ManagedProcess,
) -> (WorkerJob, WriteFileContents) {
    let (contents, write_file_streams) = WriteFileContents::open(plan, process);
    let launch = request.plan_plugins.as_ref().zip(options.plugins.as_ref());
    let job = WorkerJob::Plan(WorkerJobPlan {
        id: request.job.id.to_string(),
        attempt: request.job.attempt,
        plan: plan_to_dto(plan, None),
        write_file_streams,
        file_edits: file_edits_to_dto(plan),
        roots: roots.to_vec(),
        plugins: launch.map_or_else(Vec::new, |(launch, _)| plugin_code(launch, compiled)),
        sandbox: launch.map(|(_, options)| sandbox(options)),
        hello: launch.map(|(_, options)| hello!(WorkerJobPlanHello, options)),
        caller: launch.map(|(launch, _)| to_runtime_caller(&launch.caller)),
        recorded_steps,
        more_recorded_steps: more.then_some(true),
        verify_cross_device_move_with_checksum: options.verify_cross_device_move_with_checksum,
    });
    (job, contents)
}

pub(super) fn start_message(job: WorkerJob, options: &WorkerPoolOptions) -> SupervisorToWorker {
    SupervisorToWorker::Start(SupervisorToWorkerStart {
        job,
        heartbeat_interval_ms: options.limits.heartbeat_interval_ms(),
        synchronous_file_calls: options.synchronous_file_calls,
    })
}
