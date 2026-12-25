//! The work some plugins need before their first use, done ahead of it (compiling WebAssembly, ADR-0042).

use super::PluginHostCoordinator;

impl PluginHostCoordinator {
    /// Does what the hosts of these plugins would otherwise wait for at their first use, one plugin after
    /// another. A failure is logged and changes nothing: the first use tries again and tells its caller.
    pub async fn prepare(&self, plugin_ids: &[String]) {
        let deps = &self.0.deps;
        for plugin_id in plugin_ids {
            // One that is not enabled any more or has no server code needs nothing.
            let Ok(spec) = deps.plugins.host_spec(plugin_id) else {
                continue;
            };
            if let Err(error) = deps.pool.prepare(&spec).await {
                let fields = [
                    ("pluginId", plugin_id.as_str().into()),
                    ("error", error.message.into()),
                ];
                let message = "A plugin could not be prepared for its first use";
                deps.logger.warn(message, fields);
            }
        }
    }
}
