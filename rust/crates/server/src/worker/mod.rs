//! Counterpart of `apps/worker/src/main.ts`: a job worker process. It reaches its server only through the
//! link, and ends when the link does, so it never outlives the server.

use std::process::ExitCode;
use std::time::Duration;

use fdash_adapters::process::connect_to_parent;
use fdash_domain::JobId;
use fdash_os::process::CHANNEL_FD_VARIABLE;

use crate::environment::Environment;
use crate::{EXIT_USAGE, fail};

/// How long a finished worker waits for its last messages to be written before it ends anyway.
const EXIT_GRACE: Duration = Duration::from_secs(2);

/// Runs the job the server sends. The worker runtime is written by package A of rust-plan.md; until then
/// the worker only takes its link and ends it, which the server sees as a crash.
pub(crate) fn run_worker(job_id: &JobId, environment: &Environment) -> ExitCode {
    let channel = environment.get(CHANNEL_FD_VARIABLE);
    let link = channel.and_then(|descriptor| connect_to_parent(descriptor.to_str()?).ok());
    let Some((link, _events)) = link else {
        let reason = "The fdash worker must be started by the fdash server (no IPC channel)";
        return fail(EXIT_USAGE, &reason);
    };
    link.close_and_wait(EXIT_GRACE);
    fail(
        1,
        &format!("Job {job_id}: the Rust worker is not ported yet"),
    )
}
