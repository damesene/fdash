//! What a process of a WebAssembly plugin is told before its handshake (ADR-0042).

use fdash_contracts::CompiledPlugin;

use super::PluginProcess;

impl PluginProcess {
    /// Before the handshake of a WebAssembly plugin (ADR-0042).
    pub(in crate::plugins) fn name_compiled(&self, compiled: &CompiledPlugin) {
        self.0.peer.name_compiled(compiled);
    }
}
