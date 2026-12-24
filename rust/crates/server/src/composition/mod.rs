//! Counterpart of `apps/server/src/composition/start-core.ts`: the start of the server. Written by step I
//! of rust-plan.md; until then the server says that it cannot serve.
//!
//! Notes for that step: `serve` (`http/serve.rs`) takes a `CoreApi`, built from `CoreApiParts`; response
//! validation is on in debug builds and with `FDASH_VALIDATE_RESPONSES=1` (ADR-0040, point 7).
//! `WorkerPoolOptions.synchronous_file_calls` comes from the setting `jobs.synchronousFileCalls`.

use std::process::ExitCode;

use crate::environment::{Environment, Installation};
use crate::fail;

pub(crate) fn run_server(environment: &Environment) -> ExitCode {
    match environment.installation() {
        Ok(Installation { version, .. }) => {
            let reason = format!("fdash {version}: the Rust server is not ported yet");
            fail(1, &reason)
        }
        Err(error) => fail(1, &format!("The installation cannot be found: {error}")),
    }
}
