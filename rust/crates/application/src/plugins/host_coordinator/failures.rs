//! No counterpart: what `PluginHostCoordinator` does when a host fails, in
//! `packages/application/src/plugins/plugin-host-coordinator.ts`.

use std::sync::Arc;

use fdash_domain::DomainError;
use futures_util::FutureExt as _;

use super::Hosts;
use crate::ports::{PluginHostEvent, PluginHostExitReason};

impl Hosts {
    pub(super) fn on_event(self: &Arc<Self>, event: PluginHostEvent) {
        let logger = &self.deps.logger;
        let (plugin_ids, reason) = match event {
            PluginHostEvent::Log {
                plugin_id,
                level,
                message,
            } => {
                let fields = [("pluginId", plugin_id.into())].into_iter().collect();
                logger.log(level, &message.to_string_lossy(), fields);
                return;
            }
            PluginHostEvent::Exited { plugin_ids, reason } => (plugin_ids, reason),
        };
        let what = match reason {
            PluginHostExitReason::Stopped => None,
            PluginHostExitReason::Crashed => Some("crashed"),
            PluginHostExitReason::ProtocolError => Some("sent an invalid message"),
        };
        for plugin_id in plugin_ids {
            let is_news = self.slots().exited(&plugin_id);
            let Some(what) = what.filter(|_| is_news) else {
                continue;
            };
            let id = ("pluginId", plugin_id.as_str().into());
            let fields = [id, ("reason", reason.as_str().into())];
            logger.warn("Plugin host ended unexpectedly", fields);
            // Counted at once, so the next call already finds the backoff.
            if let Some(failures) = self.count_failure(&plugin_id) {
                let hosts = Arc::clone(self);
                let disable = async move { hosts.disable(&plugin_id, failures, what).await };
                self.deps.tasks.spawn(disable.boxed());
            }
        }
    }

    /// Counts a failure: backoff before the next start, auto-disable after too many (brief 8.10).
    pub(super) async fn failed(&self, plugin_id: &str, what: &str) {
        if let Some(failures) = self.count_failure(plugin_id) {
            self.disable(plugin_id, failures, what).await;
        }
    }

    fn count_failure(&self, plugin_id: &str) -> Option<usize> {
        let now = self.deps.clock.elapsed();
        let policy = &self.deps.limits.crash_policy;
        self.slots().failed(plugin_id, now, policy)
    }

    async fn disable(&self, plugin_id: &str, failures: usize, what: &str) {
        let minutes = self.deps.limits.crash_policy.window_ms / 60_000;
        let reason =
            format!("Disabled after {failures} failures within {minutes} minutes (last: {what})");
        let fields = [
            ("pluginId", plugin_id.into()),
            ("reason", reason.as_str().into()),
        ];
        let logger = &self.deps.logger;
        logger.error("Plugin disabled after repeated failures", fields);
        let failures = u32::try_from(failures).unwrap_or(u32::MAX);
        let plugins = &self.deps.plugins;
        if let Err(error) = plugins.auto_disable(plugin_id, &reason, failures).await {
            self.not_stored("Could not store the disabled plugin", plugin_id, &error);
        }
    }

    pub(super) fn not_stored(&self, message: &str, plugin_id: &str, error: &DomainError) {
        let error = ("error", error.message.as_str().into());
        let fields = [("pluginId", plugin_id.into()), error];
        self.deps.logger.error(message, fields);
    }
}
