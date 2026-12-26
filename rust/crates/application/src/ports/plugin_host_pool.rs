//! Port: the processes in which plugins run; the calls are in `plugin_guest.rs`.

use std::fmt;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use fdash_domain::{DomainError, text_enum};
use fdash_json::{JsonObject, WireText};

use super::{GuestExport, LogLevel, PluginGuestAnswer, PluginGuestCall};
use crate::plugins::{PluginCaller, PluginRuntime};

text_enum! {
    /// Why a plugin host process ended.
    PluginHostExitReason {
        /// Stopped on request (idle shutdown, plugin disabled, killed after a timeout, shutdown).
        Stopped = "stopped",
        /// Exited without being asked (non-zero exit, signal, out of memory).
        Crashed = "crashed",
        /// Sent an invalid message and was killed.
        ProtocolError = "protocolError",
    }
}

/// What a host needs to load a plugin. `location` comes from `PluginDiscovery`, opaque here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginHostSpec {
    pub plugin_id: String,
    pub version: String,
    pub location: String,
    /// Server entry relative to `location`.
    pub server_entry: String,
    pub runtime: PluginRuntime,
}

/// The plugin's answer to the host's `hello` (ADR-0020), as the adapter validated it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginHelloAnswer {
    /// The version of the plugin API the plugin was built for.
    pub api_version: String,
    pub requires: Vec<String>,
    pub uses: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct PluginHostCall {
    pub plugin_id: String,
    pub call: PluginGuestCall,
    /// Who the call acts for (ADR-0020); always the owner in v1.
    pub caller: PluginCaller,
    pub timeout: Duration,
}

/// Events of the pool, already validated by the adapter.
#[derive(Debug, Clone, PartialEq)]
pub enum PluginHostEvent {
    Log {
        plugin_id: String,
        level: LogLevel,
        message: WireText,
        /// What the log has of the plugin's own fields, under names that fdash uses for nothing else.
        fields: JsonObject,
    },
    /// A host process ended. `plugin_ids` lists every plugin it served at that moment, so a shared host
    /// reports one crash for all of them. Emitted exactly once per host process.
    Exited {
        plugin_ids: Vec<String>,
        reason: PluginHostExitReason,
    },
}

/// Called for every event, in order. It must not wait.
pub type PluginHostListener = Arc<dyn Fn(PluginHostEvent) + Send + Sync>;

/// `details.reason` of an activation that failed for a reason that is not the plugin's: no room on the disk, no memory.
/// It does not count as a failure of the plugin.
pub const HOST_UNAVAILABLE: &str = "unavailable";

/// Starts, calls and releases plugin hosts. Process mechanics only: when to activate, idle shutdown,
/// crash counting, backoff, capability checks and auto-disable belong to the application's
/// `PluginHostCoordinator` (ADR-0011, mirroring `JobCoordinator` and `WorkerPool` in ADR-0007).
///
/// The coordinator thinks in plugins, never in processes: whether one host serves one plugin or
/// several is this adapter's decision, invisible to the coordinator.
///
/// Promises:
/// - Hosts run with the Node permission model: read access to the host's own code and the plugin's
///   folder only; no network (a plugin's HTTP goes through the core: a task's `http.fetch` is made
///   by its worker against the manifest's `permissions.network`), no writes, child processes or
///   workers.
/// - Every message from a host is validated; an invalid one kills the host (`ProtocolError`).
/// - A call that gets no answer within its timeout fails with `PLUGIN_ERROR` and `details.reason:
///   "timeout"`; a crash during a call or an invalid result fails with `PLUGIN_ERROR` too. The host is
///   not stopped by a timeout; the coordinator decides.
#[async_trait]
pub trait PluginHostPool: fmt::Debug + Send + Sync {
    /// Receives events of every host. Set once by the coordinator.
    fn on_event(&self, listener: PluginHostListener);

    /// Does now what would make the first [`Self::activate`] of the plugin wait, and starts nothing. Errors
    /// are those of `activate`.
    async fn prepare(&self, _spec: &PluginHostSpec) -> Result<(), DomainError> {
        Ok(())
    }

    /// Loads the plugin into a host (starting one when needed), exchanges `hello` and `helloReply`,
    /// and answers the plugin's reply. The plugin's own `activate` is the coordinator's next call.
    /// Errors: `PLUGIN_ERROR` when the host cannot start, the plugin cannot be loaded or the handshake
    /// fails or times out (`details.reason`); no host keeps running for the plugin then, and no
    /// `Exited` event is needed to learn about it.
    async fn activate(&self, spec: &PluginHostSpec) -> Result<PluginHelloAnswer, DomainError>;

    /// Calls a guest export of an active plugin; the answer is validated and mapped to core types
    /// (an invalid one fails with `PLUGIN_ERROR`). While a call runs, the plugin's host imports `log`,
    /// `kv` and `settings` are served for it; the others answer `unsupported` in a plugin host.
    async fn call_export(&self, request: PluginHostCall) -> Result<PluginGuestAnswer, DomainError>;

    /// Deactivates one plugin (disable, idle shutdown). A host that serves no plugin any more is asked
    /// to end and is killed when it does not within a grace period; other plugins of a shared host keep
    /// running. Returns when the plugin is unloaded.
    async fn release(&self, plugin_id: &str);

    /// The resident set size in bytes of the process serving the plugin, read now; `None` when it is
    /// not known (no host runs for it, or the platform gives no reading).
    async fn memory_usage(&self, plugin_id: &str) -> Option<u64>;

    /// Kills the host of a plugin at once (it hung). Returns when it has exited.
    async fn kill(&self, plugin_id: &str);

    /// Stops every host. Called once at shutdown.
    async fn stop_all(&self);
}

impl dyn PluginHostPool {
    /// [`PluginHostPool::call_export`] with the answer of this export.
    pub async fn call<E: GuestExport>(
        &self,
        plugin_id: &str,
        export: E,
        caller: impl Into<PluginCaller>,
        timeout: Duration,
    ) -> Result<E::Answer, DomainError> {
        let request = PluginHostCall {
            plugin_id: plugin_id.to_owned(),
            call: export.into(),
            caller: caller.into(),
            timeout,
        };
        E::answer(plugin_id, self.call_export(request).await?)
    }
}
