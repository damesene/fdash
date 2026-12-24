//! Counterpart of `apps/worker/src/main.ts`: a job worker process. It reaches its server only through the
//! link, and ends when the link does, so it never outlives the server.

mod disk_faults;
mod local_roots;
mod sandboxes;

use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use fdash_adapters::http::UreqHttpClient;
use fdash_adapters::process::{ChildProcessLauncher, connect_to_parent};
use fdash_adapters::system::SystemClock;
use fdash_application::ports::{Clock, MessageTransport};
use fdash_domain::JobId;
use fdash_job_runtime::plugin_sandbox::PluginTools;
use fdash_job_runtime::worker_runtime::{WorkerOptions, run_worker as serve_job};
use fdash_os::process::CHANNEL_FD_VARIABLE;

use self::disk_faults::DiskFaults;
use self::local_roots::LocalRoots;
use self::sandboxes::{EndWithWorker, Sandboxes};
use crate::environment::Environment;
use crate::{EXIT_USAGE, fail};

/// How long a finished worker waits for its last messages to be written before it ends anyway.
const EXIT_GRACE: Duration = Duration::from_secs(2);

/// Runs the job the server sends. Returning ends the process and every thread of it, also one that
/// hangs in a file call.
pub(crate) fn run_worker(environment: &Environment, job_id: JobId) -> ExitCode {
    let faults = match DiskFaults::asked_for(environment) {
        Ok(faults) => faults,
        Err(reason) => return fail(EXIT_USAGE, &reason),
    };
    let channel = environment.get(CHANNEL_FD_VARIABLE);
    let link = channel.and_then(|descriptor| connect_to_parent(descriptor.to_str()?).ok());
    let Some((link, events)) = link else {
        let reason = "The fdash worker must be started by the fdash server (no IPC channel)";
        return fail(EXIT_USAGE, &reason);
    };
    let link = Arc::new(link);
    let clock: Arc<dyn Clock> = Arc::new(SystemClock);
    let launcher =
        ChildProcessLauncher::new(environment.node().into(), environment.variables().to_vec());
    let sandboxes = Arc::new(Sandboxes::new(Arc::new(launcher), job_id));
    let _end = EndWithWorker(Arc::clone(&sandboxes));
    let options = WorkerOptions {
        clock: Arc::clone(&clock),
        roots: Arc::new(LocalRoots { clock, faults }),
        plugins: Some(Arc::new(PluginTools {
            launcher: sandboxes,
            http: Arc::new(UreqHttpClient::new()),
        })),
    };
    let transport: Arc<dyn MessageTransport> = Arc::clone(&link) as _;
    let exit = serve_job(&transport, events, options);
    // The result must reach the server.
    link.close_and_wait(EXIT_GRACE);
    ExitCode::from(exit.code())
}
