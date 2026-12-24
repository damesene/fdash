//! Counterpart of the part of `start-core.ts` that makes the worker pool.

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
        worker: Program::Executable(text(&installation.worker)?),
        // Nothing is inherited. A worker starts plugin sandboxes with the Node executable.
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

/// How a worker reaches the configured roots.
#[derive(Debug)]
struct RootsOf(Arc<LocalRootRegistry>);

impl WorkerRoots for RootsOf {
    fn describe(&self, id: &RootId) -> Option<WorkerRoot> {
        self.0.describe_for_worker(id)
    }
}
