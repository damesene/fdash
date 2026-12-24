//! No counterpart: the Node core has no compiled plugins (ADR-0042).

use fdash_contracts::CompiledPlugin;

use super::PluginProcess;

impl PluginProcess {
    /// Before the handshake of a WebAssembly plugin that does not run in Node (ADR-0042).
    pub(in crate::plugins) fn name_compiled(&self, compiled: &CompiledPlugin) {
        self.0.peer.name_compiled(compiled);
    }
}
