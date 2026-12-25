//! What the process is, by its arguments.

use std::ffi::OsString;

use fdash_adapters::plugins::{COMPILER_ARGUMENT, WasmPluginArgs};
use fdash_adapters::repositories::FETCHER_ARGUMENT;
use fdash_domain::JobId;

/// What the process is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mode {
    /// Without arguments.
    Server,
    /// With `desktop` alone, as the desktop app starts its core (ADR-0041).
    Desktop,
    /// With `--fdash-job=<id>` alone, as the pool starts a worker. The id stands in the
    /// arguments so that the next start of the server can find a worker left behind.
    Worker { job_id: JobId },
    /// With `--fdash-plugin=<id>` first, as the core and its workers start a WebAssembly plugin (ADR-0042).
    Plugin(WasmPluginArgs),
    /// With `--fdash-compile-plugin` alone, as the core starts the compiler of one WebAssembly plugin.
    Compiler,
    /// With `--fdash-fetch-plugin` alone, as the core starts the process that asks a plugin repository (ADR-0047).
    Fetcher,
}

const JOB_ARGUMENT: &str = "--fdash-job=";
const DESKTOP_ARGUMENT: &str = "desktop";

impl Mode {
    /// Fails with a text for the person who started it.
    pub fn from_arguments(arguments: &[OsString]) -> Result<Self, String> {
        let unknown = || {
            let texts: Vec<_> = arguments
                .iter()
                .map(|text| text.to_string_lossy())
                .collect();
            format!(
                "Unknown arguments: {}. fdash-server takes none",
                texts.join(" ")
            )
        };
        if WasmPluginArgs::are_meant(arguments) {
            return WasmPluginArgs::parse(arguments)
                .map(Self::Plugin)
                .ok_or_else(unknown);
        }
        match arguments {
            [] => Ok(Self::Server),
            [argument] if argument == DESKTOP_ARGUMENT => Ok(Self::Desktop),
            [argument] if argument == COMPILER_ARGUMENT => Ok(Self::Compiler),
            [argument] if argument == FETCHER_ARGUMENT => Ok(Self::Fetcher),
            [argument] => {
                let id = argument
                    .to_str()
                    .and_then(|text| text.strip_prefix(JOB_ARGUMENT));
                let job_id = id
                    .and_then(|id| JobId::parse(id).ok())
                    .ok_or_else(unknown)?;
                Ok(Self::Worker { job_id })
            }
            _ => Err(unknown()),
        }
    }
}

#[cfg(test)]
mod tests {
    use fdash_domain::JobId;

    use super::Mode;

    fn mode(arguments: &[&str]) -> Option<Mode> {
        let arguments: Vec<_> = arguments.iter().map(Into::into).collect();
        Mode::from_arguments(&arguments).ok()
    }

    #[test]
    fn is_what_the_arguments_ask_for() {
        assert_eq!(mode(&[]), Some(Mode::Server));
        assert_eq!(mode(&["desktop"]), Some(Mode::Desktop));
        assert_eq!(mode(&["--fdash-compile-plugin"]), Some(Mode::Compiler));
        assert_eq!(mode(&["--fdash-fetch-plugin"]), Some(Mode::Fetcher));
        let job_id = JobId::parse("job-1").unwrap();
        assert_eq!(mode(&["--fdash-job=job-1"]), Some(Mode::Worker { job_id }));
    }

    #[test]
    fn refuses_everything_else() {
        for arguments in [
            &["--fdash-job="][..],
            &["--help"],
            &["worker"],
            &["desktop", "more"],
            &["--fdash-compile-plugin", "more"],
            &["--fdash-fetch-plugin", "more"],
            &["--fdash-job=job-1", "more"],
            &["--fdash-plugin=p"],
            &[
                "--fdash-plugin=p",
                "--plugin-dir=/p",
                "--plugin-entry=p.wasm",
            ],
        ] {
            assert_eq!(mode(arguments), None, "{arguments:?}");
        }
    }
}
