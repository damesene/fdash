//! One executable with a mode for each process: the server, the core of the desktop app, a job worker, and
//! the processes that compile and run WebAssembly plugins and those of modules.

mod compiler;
mod composition;
mod desktop;
mod environment;
mod http;
mod mode;
mod modules;
mod plugin;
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
    note_open_file_limit(raise_open_file_limit(), &mut io::stderr());
    match Mode::from_arguments(arguments) {
        Ok(Mode::Server) => composition::run_server(environment),
        Ok(Mode::Desktop) => desktop::run_desktop(environment),
        Ok(Mode::Worker { job_id }) => worker::run_worker(environment, job_id),
        Ok(Mode::Plugin(plugin)) => plugin::run_plugin(&plugin),
        Ok(Mode::Compiler) => compiler::run(),
        Ok(Mode::Module(process)) => modules::run_module_process(process),
        Err(error) => fail(EXIT_USAGE, &error),
    }
}

/// The process works without the higher limit, until very many files are open.
fn note_open_file_limit(raised: io::Result<()>, output: &mut dyn io::Write) {
    if let Err(error) = raised {
        // Nobody reads it when this fails, and the process goes on.
        drop(writeln!(
            output,
            "The limit of open files stays as it is: {error}"
        ));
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

#[cfg(test)]
mod tests {
    use std::io;

    use super::note_open_file_limit;

    #[test]
    fn says_why_the_limit_of_open_files_was_not_raised_and_goes_on() {
        let mut output = Vec::new();
        note_open_file_limit(Ok(()), &mut output);
        assert_eq!(output, b"");
        let refused = io::Error::from(io::ErrorKind::PermissionDenied);
        note_open_file_limit(Err(refused), &mut output);
        let text = String::from_utf8(output).unwrap();
        assert_eq!(
            text,
            "The limit of open files stays as it is: permission denied\n"
        );
    }
}
