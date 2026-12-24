//! No counterpart: the process that compiles one WebAssembly plugin (ADR-0042). It ends with its link, so it
//! never outlives the server.

use std::process::ExitCode;

use fdash_adapters::process::connect_to_parent;
use fdash_wasm_host::{Ended, run_compiler};

use crate::plugin::EXIT_CRASHED;
use crate::{EXIT_USAGE, fail};

/// Compiles the plugin. Returning ends the process and every thread of it, also one still at work.
pub(crate) fn run() -> ExitCode {
    let (link, events) = match connect_to_parent() {
        Ok(connected) => connected,
        Err(error) => {
            let reason = format!("An fdash compiler process must be started by fdash: {error}");
            return fail(EXIT_USAGE, &reason);
        }
    };
    let reason = match run_compiler(&link, events) {
        Ended::LinkClosed => return ExitCode::SUCCESS,
        Ended::BrokenLink(problem) => format!("the link is broken: {problem}"),
        Ended::Trapped(reason) | Ended::Failed(reason) => reason,
    };
    fail(EXIT_CRASHED, &format!("fdash compiler process: {reason}"))
}
