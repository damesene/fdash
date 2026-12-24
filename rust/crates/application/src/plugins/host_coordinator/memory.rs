//! No counterpart: how `PluginHostCoordinator` keeps the memory of its hosts bounded, in
//! `packages/application/src/plugins/plugin-host-coordinator.ts`.

use std::sync::Arc;

use fdash_json::{Json, from_integer};

use super::slots::SlotId;
use super::{End, Hosts};

impl Hosts {
    /// Recycles a host above the memory limit, between calls only: a call that started while the reading
    /// was taken keeps its host (its own end checks again). Not a failure; a host that keeps exceeding is
    /// reported (`memory_recycling.rs`).
    pub(super) async fn check_memory(self: Arc<Self>, plugin_id: String, slot: SlotId, limit: u64) {
        let bytes = self.deps.pool.memory_usage(&plugin_id).await;
        let streak = {
            let mut slots = self.slots();
            let Some(usage) = slots.usage(&plugin_id, slot) else {
                return;
            };
            usage.checking = false;
            if usage.in_flight > 0 || bytes.is_none_or(|bytes| bytes <= limit) {
                return;
            }
            slots.stop(&plugin_id);
            let window_ms = self.deps.limits.crash_policy.window_ms;
            slots.recycled(&plugin_id, self.deps.clock.elapsed(), window_ms)
        };
        let logger = &self.deps.logger;
        let id = || ("pluginId", plugin_id.as_str().into());
        let limit = || ("limitMegabytes", megabytes(limit));
        let resident = ("residentMegabytes", megabytes(bytes.unwrap_or(0)));
        logger.warn(
            "Plugin host above its memory limit; starting it afresh",
            [id(), resident, limit()],
        );
        if let Some(recycles) = streak {
            let message = "Plugin host keeps exceeding its memory limit";
            logger.error(message, [id(), ("recycles", count(recycles)), limit()]);
        }
        self.end(&plugin_id, End::Release).await;
    }
}

fn megabytes(bytes: u64) -> Json {
    const MEGABYTE: u64 = 1 << 20;
    let rounded = bytes.saturating_add(MEGABYTE / 2) / MEGABYTE;
    Json::Number(from_integer(i64::try_from(rounded).unwrap_or(i64::MAX)))
}

fn count(count: usize) -> Json {
    Json::Number(from_integer(i64::try_from(count).unwrap_or(i64::MAX)))
}
