//! The process that asks a plugin repository for its index or for one package (ADR-0047). It ends with its link,
//! so it never outlives the server, and writes no files.

use std::io::{self, Write as _};
use std::sync::Arc;

use fdash_adapters::http::UreqHttpClient;
use fdash_adapters::process::connect_to_parent;
use fdash_adapters::system::SystemClock;
use fdash_core_api::modules::ProcessFailure;
use fdash_os::process::limit_memory;

use super::fetcher::{FetcherEnd, run_fetcher};

/// An index of 1 MiB and what it is read into need far less; a package passes through in small pieces.
const MAX_MEMORY: u64 = 512 << 20;

/// Answers the core's one request. Returning ends the process and every thread of it, also one that still waits
/// for the network.
pub(crate) fn run_fetcher_process() -> Result<(), ProcessFailure> {
    if let Err(error) = limit_memory(MAX_MEMORY) {
        // Not worth refusing plugins for.
        let _nobody_reads = writeln!(
            io::stderr(),
            "fdash fetcher process: its memory has no limit: {error}"
        );
    }
    let (link, events) = match connect_to_parent() {
        Ok(connected) => connected,
        Err(error) => {
            let reason = format!("An fdash fetcher process must be started by fdash: {error}");
            return Err(ProcessFailure::Usage(reason));
        }
    };
    let (http, clock) = (
        Arc::new(UreqHttpClient::for_public_hosts()),
        Arc::new(SystemClock),
    );
    match run_fetcher(Arc::new(link), events, http, clock) {
        FetcherEnd::LinkClosed => Ok(()),
        FetcherEnd::BrokenLink(problem) => {
            let reason = format!("fdash fetcher process: the link is broken: {problem}");
            Err(ProcessFailure::Broken(reason))
        }
    }
}
