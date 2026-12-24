//! Counterpart of `apps/server/src/main.ts` and `apps/worker/src/main.ts`: reads the arguments and the
//! environment, the only place that does.

use std::env;
use std::process::ExitCode;

#[expect(clippy::disallowed_methods, reason = "startup reads them, once")]
fn main() -> ExitCode {
    let arguments: Vec<_> = env::args_os().skip(1).collect();
    fdash_server::run(&arguments, &fdash_server::Environment::new(env::vars_os()))
}
