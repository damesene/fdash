//! The server's executable with a plugin process as one more mode, as the job worker is one.

use std::env;
use std::process::ExitCode;

fn main() -> ExitCode {
    let arguments: Vec<_> = env::args_os().skip(1).collect();
    #[cfg(feature = "host")]
    if let Some(code) = plugin_process(&arguments) {
        return code;
    }
    fdash_server::run(&arguments, &fdash_server::Environment::new(env::vars_os()))
}

#[cfg(feature = "host")]
fn plugin_process(arguments: &[std::ffi::OsString]) -> Option<ExitCode> {
    use fdash_wasm_host_trial::process::{Launch, run};
    let value = |name: &str| {
        arguments
            .iter()
            .find_map(|argument| argument.to_str()?.strip_prefix(name))
    };
    let file = std::path::PathBuf::from(value("--plugin-dir=")?).join(value("--plugin-entry=")?);
    let launch = Launch {
        plugin_id: value("--fdash-plugin=")?.to_owned(),
        file,
        ..Launch::default()
    };
    Some(if run(&launch).is_ok() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    })
}
