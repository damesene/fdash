//! No counterpart: the Node core runs WebAssembly plugins in its plugin host as well. How this core starts them:
//! its own executable in another mode (ADR-0042).

use std::ffi::OsString;
use std::path::Path;
use std::{fs, io};

use fdash_application::ports::Program;
use fdash_contracts::{PluginHostArgs, parse_plugin_host_args, plugin_host_args};

const MEMORY: &str = "--wasm-memory-megabytes=";

/// What runs the plugins with a `.wasm` entry. The core accepts one only with `runtime: "wasm"`, so the entry
/// tells the runtimes apart.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WasmProgram {
    /// The executable of this core.
    pub executable: String,
    /// What the memories and tables of a plugin may take together.
    pub max_megabytes: u64,
}

/// What a WebAssembly plugin process is told in its arguments.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WasmPluginArgs {
    pub plugin: PluginHostArgs,
    pub max_megabytes: u64,
}

/// The program and all arguments of a plugin process. Without `wasm`, `node` runs every plugin.
pub(super) fn plugin_program(
    wasm: Option<&WasmProgram>,
    entry: &str,
    mut args: Vec<String>,
    node: impl FnOnce() -> Program,
) -> (Program, Vec<String>) {
    match wasm.filter(|_| entry.strip_suffix(".wasm").is_some()) {
        Some(wasm) => {
            args.push(format!("{MEMORY}{}", wasm.max_megabytes));
            (Program::Executable(wasm.executable.clone()), args)
        }
        None => (node(), args),
    }
}

impl WasmPluginArgs {
    /// Whether these are the arguments of a plugin process at all; reading them may still fail.
    pub fn are_meant(arguments: &[OsString]) -> bool {
        let [plugin, ..] = plugin_host_args("", "".as_ref(), "");
        let prefix = plugin.to_string_lossy();
        let first = arguments.first().and_then(|argument| argument.to_str());
        first.is_some_and(|argument| argument.starts_with(&*prefix))
    }

    pub fn parse(arguments: &[OsString]) -> Option<Self> {
        let mut texts = arguments.iter().filter_map(|argument| argument.to_str());
        let megabytes = texts.find_map(|argument| argument.strip_prefix(MEMORY))?;
        Some(Self {
            plugin: parse_plugin_host_args(arguments)?,
            max_megabytes: megabytes.parse().ok()?,
        })
    }

    /// Reads the component. It blocks.
    #[expect(
        clippy::disallowed_methods,
        reason = "the plugin's process reads its one file, once"
    )]
    pub fn read_entry(&self) -> io::Result<Vec<u8>> {
        let mut file = Path::new(&self.plugin.location).to_owned();
        file.extend(self.plugin.entry.split('/'));
        fs::read(file)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugins::plugin_args;

    fn started(wasm: Option<&WasmProgram>, entry: &str) -> (Program, Vec<OsString>) {
        let args = plugin_args("p", "/plugins/p", entry);
        let node = || Program::Executable("node".to_owned());
        let (program, args) = plugin_program(wasm, entry, args, node);
        (program, args.iter().map(OsString::from).collect())
    }

    #[test]
    fn only_a_webassembly_entry_runs_without_node() {
        let wasm = WasmProgram {
            executable: "/app/fdash-server".to_owned(),
            max_megabytes: 64,
        };
        let node = Program::Executable("node".to_owned());
        let (program, args) = started(Some(&wasm), "dist/server.wasm");
        assert_eq!(program, Program::Executable(wasm.executable.clone()));
        let read = WasmPluginArgs::parse(&args).unwrap();
        assert_eq!(read.max_megabytes, 64);
        assert_eq!(read.plugin.entry, "dist/server.wasm");
        assert!(WasmPluginArgs::are_meant(&args));

        assert_eq!(started(None, "dist/server.wasm").0, node);
        let (program, args) = started(Some(&wasm), "dist/server.js");
        assert_eq!(program, node);
        assert_eq!(WasmPluginArgs::parse(&args), None);
    }

    #[test]
    fn other_arguments_are_of_another_mode() {
        for arguments in [&[][..], &["desktop"], &["--fdash-job=1"]] {
            let arguments: Vec<_> = arguments.iter().map(OsString::from).collect();
            assert!(!WasmPluginArgs::are_meant(&arguments));
        }
    }
}
