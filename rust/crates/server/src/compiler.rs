//! No counterpart: the process that compiles one WebAssembly plugin (ADR-0042). It ends with its link, so it
//! never outlives the server.

use std::io::{self, Write as _};
use std::process::ExitCode;

use fdash_adapters::process::connect_to_parent;
use fdash_os::process::limit_memory;
use fdash_wasm_host::{Ended, run_compiler};

use crate::plugin::EXIT_CRASHED;
use crate::{EXIT_USAGE, fail};

/// What the compiler may take: ten times what the largest plugin of fdash needs (98 MB for `renditions` on
/// 2026-12-24), but not all of the machine. What a component makes it need is up to who wrote that.
const MAX_MEMORY: u64 = 1 << 30;

/// Compiles the plugin. Returning ends the process and every thread of it, also one still at work.
pub(crate) fn run() -> ExitCode {
    if let Err(error) = limit_memory(MAX_MEMORY) {
        // Not worth refusing plugins for.
        let _nobody_reads = writeln!(
            io::stderr(),
            "fdash compiler process: its memory has no limit: {error}"
        );
    }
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
