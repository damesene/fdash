//! Starts the process of a plugin for a job and checks its handshake (ADR-0013).

use std::sync::Arc;
use std::time::Duration;

use fdash_application::plugins::{PluginHostOffer, incompatibility};
use fdash_application::ports::{
    LogLevel, PluginHelloAnswer, ProcessLauncher, ProcessSpec, Program,
};
use fdash_contracts::{WorkerPluginCode, WorkerPluginSandbox};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::{JsonObject, WireText};

use crate::plugins::host_pool::{plugin_args, plugin_permissions};
use crate::plugins::plugin_process::{HostImports, Imports, PluginProcess, PluginProcessEvent};
use crate::plugins::wasm_program::{WasmProgram, plugin_program};
use crate::process::SandboxHello;

/// How long the handshake (loading the plugin included) may take.
pub const SANDBOX_HELLO_TIMEOUT: Duration = Duration::from_secs(30);

/// Hears what a plugin logs: the plugin's id, the level, the line and what the log has of its fields.
pub type SandboxLog = Arc<dyn Fn(&str, LogLevel, WireText, JsonObject) + Send + Sync>;

/// Starts the process of a plugin for a job (ADR-0013): with read access to the application and the
/// plugin's folder only, no writes, no network, no children, and in the process group of the worker, so it
/// dies with it. Its link is served on the current runtime.
pub fn start_sandbox(
    launcher: &dyn ProcessLauncher,
    plugin: &WorkerPluginCode,
    launch: &WorkerPluginSandbox,
    imports: Arc<dyn HostImports>,
    log: SandboxLog,
) -> Result<PluginProcess, DomainError> {
    let [plugin_id, directory, server_entry] =
        [&plugin.id, &plugin.directory, &plugin.server_entry].map(text);
    let wasm = launch.wasm.as_ref().map(|wasm| WasmProgram {
        executable: text(&wasm.executable),
        max_megabytes: wasm.max_megabytes,
    });
    let node = || Program::Node {
        entry: text(&launch.entry),
        runtime_args: texts(&launch.runtime_args),
        permissions: Some(plugin_permissions(&texts(&launch.read_paths), &directory)),
    };
    let args = plugin_args(&plugin_id, &directory, &server_entry);
    let (program, args) = plugin_program(wasm.as_ref(), &server_entry, args, node)?;
    let started = launcher.spawn(&ProcessSpec {
        program,
        args,
        env: Vec::new(),
        same_group: true,
    })?;
    let id = plugin_id.clone();
    let listener = Box::new(move |event| {
        if let PluginProcessEvent::Log {
            level,
            message,
            fields,
        } = event
        {
            log(&id, level, message, fields);
        }
    });
    let imports = Imports::Job(imports);
    let process = PluginProcess::serve(&plugin_id, started, imports, listener);
    if let Some(compiled) = &plugin.compiled {
        process.name_compiled(compiled);
    }
    Ok(process)
}

/// What the job says to its plugins, from the message that started it.
pub fn sandbox_hello(
    host_version: &WireText,
    api_versions: &[WireText],
    capabilities: &[WireText],
) -> SandboxHello {
    SandboxHello {
        host_version: text(host_version),
        api_versions: texts(api_versions),
        capabilities: texts(capabilities),
    }
}

/// Why a job may not run the plugin that gave this answer (brief 8.5): the same rule as for its host, so
/// a plugin refused there runs no task or operation either (M5-5). `None` when it may run.
pub fn handshake_refusal(
    plugin_id: &str,
    answer: &PluginHelloAnswer,
    hello: &SandboxHello,
) -> Option<DomainError> {
    let offer = PluginHostOffer {
        api_versions: hello.api_versions.clone(),
        capabilities: hello.capabilities.clone(),
    };
    let reason = incompatibility(answer, &offer)?;
    let message = format!("The plugin cannot run here: {reason}");
    let error = DomainError::new(DomainErrorCode::PluginError, message);
    Some(error.with_details([
        ("pluginId", plugin_id.into()),
        ("reason", "handshake".into()),
    ]))
}

pub(super) fn text(text: &WireText) -> String {
    text.to_string_lossy().into_owned()
}

fn texts(all: &[WireText]) -> Vec<String> {
    all.iter().map(text).collect()
}
