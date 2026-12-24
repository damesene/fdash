//! Counterpart of `apps/server`, `apps/worker` and `apps/desktop/src/core`: one executable with a mode for
//! each.

mod composition;
mod desktop;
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

use fdash_os::process::raise_open_file_limit;

pub use environment::{Environment, Installation};
pub use http::{HttpOptions, serve};
pub use mode::Mode;
pub use static_files::WebApp;

/// Runs what the arguments ask for and answers the exit code of the process.
pub fn run(arguments: &[OsString], environment: &Environment) -> ExitCode {
    if let Err(error) = raise_open_file_limit() {
        // The process works without it, until very many files are open.
        say(&format!("The limit of open files stays as it is: {error}"));
    }
    match Mode::from_arguments(arguments) {
        Ok(Mode::Server) => composition::run_server(environment),
        Ok(Mode::Desktop) => desktop::run_desktop(environment),
        Ok(Mode::Worker { .. }) => worker::run_worker(environment),
        Err(error) => fail(EXIT_USAGE, &error),
    }
}

/// `EX_USAGE` of `sysexits.h`, as the worker of the Node core ends when nobody can use it.
const EXIT_USAGE: u8 = 64;

/// Says on the standard error output why the process ends. Before the log exists there is no other
/// place.
fn fail(code: u8, reason: &dyn fmt::Display) -> ExitCode {
    say(reason);
    ExitCode::from(code)
}

/// Writes to the standard error output. When that fails nobody reads it, so the process goes on.
fn say(text: &dyn fmt::Display) {
    drop(writeln!(io::stderr(), "{text}"));
}
