//! Counterpart of `packages/adapters-node/src/process/worker-pool-options.ts`.

use std::fmt;
use std::sync::Arc;
use std::time::Duration;

use fdash_application::plugins::PluginStoreAccess;
use fdash_application::ports::{Clock, Logger, ProcessLauncher, Program, RootRegistry};
use fdash_contracts::WorkerRoot;
use fdash_domain::RootId;

use crate::plugins::WasmProgram;
use crate::process::orphan_workers::OrphanWorkers;

#[derive(Debug, Clone)]
pub struct WorkerPoolOptions {
    pub launcher: Arc<dyn ProcessLauncher>,
    /// What a worker runs; it gets [`WORKER_JOB_ARG`](super::WORKER_JOB_ARG) with its job's id.
    pub worker: Program,
    /// The worker's environment; the server's is not inherited.
    pub env: Vec<(String, String)>,
    pub worker_roots: Arc<dyn WorkerRoots>,
    /// Used to delete announced partial files of killed workers.
    pub roots: Arc<dyn RootRegistry>,
    pub logger: Arc<dyn Logger>,
    pub clock: Arc<dyn Clock>,
    pub limits: WorkerLimits,
    pub verify_cross_device_move_with_checksum: bool,
    /// `jobs.synchronousFileCalls`: a Node worker calls local filesystems synchronously (ADR-0039), a
    /// Rust worker watches its calls for a disk that hangs (ADR-0040, 2).
    pub synchronous_file_calls: bool,
    /// Finds and kills leftover workers of a previous server run.
    pub orphans: Option<Arc<dyn OrphanWorkers>>,
    /// How plugin code runs in jobs (ADR-0013, ADR-0024); without it such jobs fail as unsupported.
    pub plugins: Option<WorkerPluginOptions>,
}

/// How a worker reaches the configured roots.
pub trait WorkerRoots: fmt::Debug + Send + Sync {
    /// The root's OS path and probed capabilities; `None` for an unknown id.
    fn describe(&self, id: &RootId) -> Option<WorkerRoot>;
}

/// How long the pool waits for a worker.
#[derive(Debug, Clone, Copy)]
pub struct WorkerLimits {
    /// Without a message for this long, a worker is killed.
    pub heartbeat_timeout: Duration,
    /// After a cancel, how long until SIGTERM.
    pub cancel_grace: Duration,
    /// After SIGTERM, how long until SIGKILL (brief 7.4: 3 s).
    pub kill_grace: Duration,
    /// How long a cleanup worker may run before it is killed and the jobs that wait for it start
    /// anyway (R-B1): ample for walking the trees of the interrupted jobs (at most 100,000 entries
    /// each), short enough that a walk stuck on a hung mount does not hold the resumed jobs for long.
    pub cleanup: Duration,
}

impl Default for WorkerLimits {
    fn default() -> Self {
        Self {
            heartbeat_timeout: Duration::from_secs(15),
            cancel_grace: Duration::from_secs(5),
            kill_grace: Duration::from_secs(3),
            cleanup: Duration::from_mins(5),
        }
    }
}

/// What a worker needs to run plugin code in a sandbox process of its own.
#[derive(Debug, Clone)]
pub struct WorkerPluginOptions {
    /// The plugin process entry (`apps/plugin-host/dist/main.js`).
    pub sandbox_entry: String,
    /// Runs WebAssembly plugins; without it they run in Node too.
    pub wasm: Option<WasmProgram>,
    pub runtime_args: Vec<String>,
    /// Locations the sandbox's own code needs to read (the application folder).
    pub read_paths: Vec<String>,
    pub hello: SandboxHello,
    /// Serves the task's `kv` and `settings` requests (only the server writes them).
    pub store: Arc<dyn PluginStoreAccess>,
}

/// What a sandbox announces to the plugin in `lifecycle.hello`.
#[derive(Debug, Clone)]
pub struct SandboxHello {
    pub host_version: String,
    pub sdk_versions: Vec<String>,
    pub capabilities: Vec<String>,
}

/// The heartbeat interval for a heartbeat timeout (P-9): at least three heartbeats fit into the
/// timeout, so a worker that waits for an answer (and sends only heartbeats) is never killed as
/// unresponsive, whatever timeout the configuration sets.
pub fn heartbeat_interval_for(timeout: Duration) -> Duration {
    const LONGEST: Duration = Duration::from_secs(2);
    const SHORTEST: Duration = Duration::from_millis(1);
    let third = timeout.as_millis() / 3;
    Duration::from_millis(u64::try_from(third).unwrap_or(u64::MAX)).clamp(SHORTEST, LONGEST)
}

impl WorkerLimits {
    pub(super) fn heartbeat_interval_ms(&self) -> u64 {
        let interval = heartbeat_interval_for(self.heartbeat_timeout);
        u64::try_from(interval.as_millis()).unwrap_or(u64::MAX)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn three_heartbeats_fit_into_the_timeout_and_one_comes_every_two_seconds() {
        let interval = |ms| heartbeat_interval_for(Duration::from_millis(ms)).as_millis();
        assert_eq!(interval(1_000), 333);
        assert_eq!(interval(3_000), 1_000);
        assert_eq!(interval(15_000), 2_000);
        for seconds in [1, 2, 5, 60] {
            assert!(interval(seconds * 1_000) * 3 <= u128::from(seconds) * 1_000);
        }
    }
}
