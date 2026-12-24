//! Counterpart of the options in `packages/adapters-node/src/plugins/fork-plugin-host-pool.ts`.

use std::sync::Arc;
use std::time::Duration;

use fdash_application::plugins::PluginStoreAccess;
use fdash_application::ports::{Logger, ProcessLauncher};

use crate::plugins::compiled_plugins::WasmPlugins;
use crate::plugins::leftover_hosts::HostOwner;
use crate::process::SandboxHello;

#[derive(Debug, Clone)]
pub struct PluginHostPoolOptions {
    pub launcher: Arc<dyn ProcessLauncher>,
    /// The plugin host entry (`apps/plugin-host/dist/main.js`).
    pub host_entry: String,
    /// Runs WebAssembly plugins; without it they run in Node too.
    pub wasm: Option<WasmPlugins>,
    /// Extra runtime flags, for example a resolution condition when running from sources.
    pub runtime_args: Vec<String>,
    /// Locations the host's own code needs to read (its app and dependencies).
    pub host_read_paths: Vec<String>,
    /// What the host announces in `hello` (ADR-0020).
    pub hello: SandboxHello,
    pub logger: Arc<dyn Logger>,
    /// Serves the plugins' `kv` and `settings` host imports.
    pub store: Arc<dyn PluginStoreAccess>,
    /// Longest wait for the plugin's answer to `hello`, loading included.
    pub handshake_timeout: Duration,
    /// After `deactivate` and closing the link, how long until SIGTERM, and again until SIGKILL.
    pub stop_grace: Duration,
    /// Built-in plugins whose host may start worker threads (ADR-0034, codec choice: `wasm-vips` is
    /// built with threads). Only an exact match gets `--allow-worker` and the capability
    /// `wasm.threads`; nothing a manifest says grants it.
    pub trusted_worker_plugins: Vec<TrustedWorkerPlugin>,
    /// Told to the hosts, so that a later start finds those this process leaves behind.
    pub owner: Option<HostOwner>,
}

/// A built-in plugin the core lets start worker threads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrustedWorkerPlugin {
    pub plugin_id: String,
    /// [`plugin_package_digest`] of the package fdash shipped, taken at startup from the application
    /// folder.
    pub sha256: String,
}
