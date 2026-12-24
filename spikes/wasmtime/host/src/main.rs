//! Stands in for Node in the trial (`FDASH_NODE`): a plugin process of a `.wasm` entry runs in wasmtime; anything
//! else goes on to the real Node. Next to the executable lies `fdash-wasm-host.conf` with `name=value` lines, because
//! the core gives its children no variables of its own: `node`, `cache`, `memory-megabytes` (else the limit the core gives Node).

use std::ffi::OsString;
use std::path::PathBuf;
use std::process::{Command, ExitCode};
use std::{env, fs};

use fdash_wasm_host_trial::limits::Limits;
use fdash_wasm_host_trial::process::{Launch, run};

fn setting(settings: &str, name: &str) -> Option<String> {
    settings.lines().find_map(|line| {
        Some(
            line.strip_prefix(name)?
                .strip_prefix('=')?
                .trim()
                .to_owned(),
        )
    })
}

fn main() -> ExitCode {
    let args: Vec<OsString> = env::args_os().skip(1).collect();
    let value = |name: &str| {
        args.iter().find_map(|arg| {
            arg.to_str()?
                .strip_prefix(name)?
                .strip_prefix('=')
                .map(str::to_owned)
        })
    };
    let beside = env::current_exe().map(|at| at.with_file_name("fdash-wasm-host.conf"));
    let settings = beside.and_then(fs::read_to_string).unwrap_or_default();
    let (Some(plugin_id), Some(folder), Some(entry)) = (
        value("--fdash-plugin"),
        value("--plugin-dir"),
        value("--plugin-entry"),
    ) else {
        return node(&settings, &args);
    };
    if !entry.ends_with(".wasm") {
        return node(&settings, &args);
    }
    let launch = Launch {
        plugin_id,
        file: PathBuf::from(folder).join(entry),
        limits: Limits {
            memory_bytes: setting(&settings, "memory-megabytes")
                .or_else(|| value("--max-old-space-size"))
                .and_then(|text| text.parse::<usize>().ok())
                .map(|size| size << 20),
        },
        cache: setting(&settings, "cache").map(PathBuf::from),
    };
    match run(&launch) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("fdash plugin process: {error}");
            ExitCode::FAILURE
        }
    }
}

/// Unix: this process becomes Node and keeps the link. Windows has no such thing; there only calls without a link
/// (`--version`) are passed on.
fn node(settings: &str, args: &[OsString]) -> ExitCode {
    let mut command = Command::new(setting(settings, "node").unwrap_or_else(|| "node".to_owned()));
    command.args(args);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt as _;
        eprintln!("fdash-wasm-host: {}", command.exec());
        ExitCode::FAILURE
    }
    #[cfg(windows)]
    match command.status() {
        Ok(status) => ExitCode::from(
            status
                .code()
                .and_then(|code| u8::try_from(code).ok())
                .unwrap_or(1),
        ),
        Err(error) => {
            eprintln!("fdash-wasm-host: {error}");
            ExitCode::FAILURE
        }
    }
}
