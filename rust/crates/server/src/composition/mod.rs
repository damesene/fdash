//! Counterpart of `apps/server/src/composition/start-core.ts`: the start of the server. Written by step I
//! of rust-plan.md; until then the server says that it cannot serve.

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
