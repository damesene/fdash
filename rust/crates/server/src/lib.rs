//! Counterpart of `apps/server` and `apps/worker`: one executable with the modes server and worker.

mod composition;
mod environment;
mod http;
mod mode;
mod static_files;
mod worker;
mod ws;

use std::ffi::OsString;
use std::fmt;
use std::io::{self, Write as _};
use std::process::ExitCode;

pub use environment::{Environment, Installation};
pub use http::{HttpOptions, serve};
pub use mode::Mode;
pub use static_files::WebApp;

/// Runs what the arguments ask for and answers the exit code of the process.
pub fn run(arguments: &[OsString], environment: &Environment) -> ExitCode {
    match Mode::from_arguments(arguments) {
        Ok(Mode::Server) => composition::run_server(environment),
        Ok(Mode::Worker { job_id }) => worker::run_worker(&job_id, environment),
        Err(error) => fail(EXIT_USAGE, &error),
    }
}

/// `EX_USAGE` of `sysexits.h`, as the worker of the Node core ends when nobody can use it.
const EXIT_USAGE: u8 = 64;

/// Says on the standard error output why the process ends. Before the log exists there is no other
/// place.
fn fail(code: u8, reason: &dyn fmt::Display) -> ExitCode {
    // Nobody reads it when this fails, and the exit code says enough.
    drop(writeln!(io::stderr(), "{reason}"));
    ExitCode::from(code)
}
