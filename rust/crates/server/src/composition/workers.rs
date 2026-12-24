//! Counterpart of the part of `start-core.ts` that makes the worker pool.

use std::ffi::OsStr;
use std::sync::Arc;
use std::time::Duration;

use fdash_adapters::process::{
    ProcessWorkerPool, RunningOrphans, WorkerLimits, WorkerPluginOptions, WorkerPoolOptions,
    WorkerRoots,
};
use fdash_adapters::vfs::LocalRootRegistry;
use fdash_application::InstanceConfig;
use fdash_application::ports::{Clock, Logger, ProcessLauncher, Program};
use fdash_contracts::WorkerRoot;
use fdash_domain::RootId;

use super::start_core::text;
use crate::environment::{Installation, NODE_VARIABLE};

/// Heap limit of a Node worker (P-14): a runaway one is reported as crashed before it can push the host
/// into swap. A Rust worker has no such limit of its own.
const NODE_WORKER_HEAP: &str = "--max-old-space-size=1024";

pub(super) fn worker_pool(
    installation: &Installation,
    config: &InstanceConfig,
    launcher: Arc<dyn ProcessLauncher>,
    roots: &Arc<LocalRootRegistry>,
    plugins: WorkerPluginOptions,
    logger: &Arc<dyn Logger>,
    clock: &Arc<dyn Clock>,
) -> Result<ProcessWorkerPool, String> {
    let jobs = &config.jobs;
    Ok(ProcessWorkerPool::new(WorkerPoolOptions {
        launcher,
        orphans: Some(Arc::new(RunningOrphans::new(&installation.worker))),
        worker: worker_program(installation)?,
        // Nothing is inherited. A Rust worker starts plugin sandboxes with the Node executable.
        env: vec![(NODE_VARIABLE.to_owned(), text(&installation.node)?)],
        worker_roots: Arc::new(RootsOf(Arc::clone(roots))),
        roots: roots.clone(),
        logger: Arc::clone(logger),
        clock: Arc::clone(clock),
        limits: worker_limits(config),
        verify_cross_device_move_with_checksum: jobs.verify_cross_device_move_with_checksum,
        synchronous_file_calls: jobs.synchronous_file_calls,
        plugins: Some(plugins),
    }))
}

fn worker_limits(config: &InstanceConfig) -> WorkerLimits {
    WorkerLimits {
        heartbeat_timeout: Duration::from_secs(config.jobs.heartbeat_timeout_seconds.into()),
        cancel_grace: Duration::from_secs(config.jobs.cancel_grace_seconds.into()),
        ..WorkerLimits::default()
    }
}

/// This executable, or the worker of the Node core (`FDASH_WORKER_ENTRY` names its script).
fn worker_program(installation: &Installation) -> Result<Program, String> {
    let entry = text(&installation.worker)?;
    let extension = installation.worker.extension().and_then(OsStr::to_str);
    Ok(if let Some("js" | "cjs" | "mjs") = extension {
        Program::Node {
            entry,
            runtime_args: vec![NODE_WORKER_HEAP.to_owned()],
            permissions: None,
        }
    } else {
        Program::Executable(entry)
    })
}

/// How a worker reaches the configured roots.
#[derive(Debug)]
struct RootsOf(Arc<LocalRootRegistry>);

impl WorkerRoots for RootsOf {
    fn describe(&self, id: &RootId) -> Option<WorkerRoot> {
        self.0.describe_for_worker(id)
    }
}
