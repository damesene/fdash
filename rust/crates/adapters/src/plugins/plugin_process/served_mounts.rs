//! The mounts open in a plugin process, whose source files it reads.

use std::sync::Arc;

use fdash_application::mounts::MountSource;

use super::PluginProcess;

impl PluginProcess {
    /// Whether mount `id` was opened in this process (a restarted process has none).
    pub(in crate::plugins) fn has_mount(&self, id: u64) -> bool {
        self.0.state().mounts.contains_key(&id)
    }

    /// Serves `source.read` of mount `id` from `source` until [`Self::forget_mount`].
    pub(in crate::plugins) fn remember_mount(&self, id: u64, source: Arc<dyn MountSource>) {
        self.0.state().mounts.insert(id, source);
    }

    pub(in crate::plugins) fn forget_mount(&self, id: u64) {
        self.0.state().mounts.remove(&id);
    }
}
