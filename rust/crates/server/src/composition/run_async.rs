//! No counterpart: what the server and the core of the desktop app share around the core. In Node each
//! entry has it.

use std::process::ExitCode;
use std::thread::available_parallelism;

use tokio::runtime;

use super::start_core::StartedCore;
use crate::fail;

/// Requests wait for files and for the database on threads of their own, so few are enough.
const MOST_RUNTIME_THREADS: usize = 4;

/// Runs `serve`, which answers the exit code of the process or a text for the operator.
pub(crate) fn run_async(serve: impl Future<Output = Result<u8, String>>) -> ExitCode {
    let threads = available_parallelism().map_or(1, usize::from);
    let runtime = runtime::Builder::new_multi_thread()
        .worker_threads(threads.min(MOST_RUNTIME_THREADS))
        .enable_all()
        .build();
    let runtime = match runtime {
        Ok(runtime) => runtime,
        Err(error) => return fail(1, &format!("fdash cannot start its threads: {error}")),
    };
    let ended = runtime.block_on(serve);
    // A thread that hangs in a file call must not hold the end of the process.
    runtime.shutdown_background();
    match ended {
        Ok(code) => ExitCode::from(code),
        Err(reason) => fail(1, &reason),
    }
}

/// Ends the core and answers the exit code of the process.
pub(crate) async fn end_core(started: &StartedCore) -> u8 {
    match started.shutdown().await {
        Ok(()) => 0,
        Err(error) => {
            let reason = [("error", error.message.into())];
            started.logger.error("Shutdown failed", reason);
            1
        }
    }
}
