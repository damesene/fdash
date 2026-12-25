//! A process that runs a WebAssembly plugin: a plugin host of the server or a plugin sandbox of a job worker.
//! It ends with its link, so it never outlives its parent.

use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use fdash_adapters::plugins::WasmPluginArgs;
use fdash_adapters::process::connect_to_parent;
use fdash_contracts::plugin_runtime::PLUGIN_API_VERSION;
use fdash_wasm_host::{Ended, HostOptions, run};

use crate::{EXIT_USAGE, fail};

/// `EX_SOFTWARE` of `sysexits.h`: the plugin has ended itself.
pub(crate) const EXIT_CRASHED: u8 = 70;
/// How long the last messages may take to be written, for example what the plugin logged before it trapped.
const EXIT_GRACE: Duration = Duration::from_secs(2);

#[expect(
    clippy::disallowed_methods,
    reason = "the plugin's process reads its one file, once"
)]
fn read(file: &str) -> Result<Vec<u8>, String> {
    std::fs::read(file).map_err(|error| error.to_string())
}

/// Runs the plugin. Returning ends the process and every thread of it, also one in an endless loop.
pub(crate) fn run_plugin(args: &WasmPluginArgs) -> ExitCode {
    let (link, events) = match connect_to_parent() {
        Ok(connected) => connected,
        Err(error) => {
            let reason = format!("An fdash plugin process must be started by fdash: {error}");
            return fail(EXIT_USAGE, &reason);
        }
    };
    let link = Arc::new(link);
    let megabytes = usize::try_from(args.max_megabytes).unwrap_or(usize::MAX);
    let options = HostOptions {
        plugin_id: args.plugin.plugin_id.clone(),
        api_version: PLUGIN_API_VERSION.to_owned(),
        memory_bytes: megabytes.saturating_mul(1 << 20),
    };
    let reason = match run(options, read, Arc::clone(&link) as _, events) {
        Ended::LinkClosed => return ExitCode::SUCCESS,
        Ended::BrokenLink(problem) => format!("the link is broken: {problem}"),
        Ended::Trapped(reason) => format!("the WebAssembly plugin trapped: {reason}"),
        Ended::Failed(reason) => reason,
    };
    link.close_and_wait(EXIT_GRACE);
    fail(EXIT_CRASHED, &format!("fdash plugin process: {reason}"))
}
