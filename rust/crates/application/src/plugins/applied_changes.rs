//! No counterpart: what `PluginManager` in `packages/application/src/plugins/plugin-manager.ts` does with
//! the package changes applied at the start.

use std::collections::HashMap;

use fdash_domain::DomainError;

use super::state_records::StateRecords;
use super::{PluginManagerDeps, PluginPendingChange};
use crate::ports::{AppliedPluginChange, error_field};

/// Logs the changes applied at this start and deletes the data of removed plugins where the owner asked
/// for it. Answers the errors of those that failed, by plugin id.
pub(super) async fn note_applied(
    deps: &PluginManagerDeps,
    records: &StateRecords,
    applied: Vec<AppliedPluginChange>,
) -> HashMap<String, DomainError> {
    let mut failed = HashMap::new();
    for AppliedPluginChange { change, error } in applied {
        let plugin_id = change.plugin_id.as_str();
        let kind = match change.change {
            PluginPendingChange::Install { .. } => "install",
            PluginPendingChange::Upgrade { .. } => "upgrade",
            PluginPendingChange::Remove => "remove",
        };
        let fields = [("pluginId", plugin_id.into()), ("change", kind.into())];
        if let Some(error) = error {
            let fields = fields.into_iter().chain([("error", error_field(&error))]);
            deps.logger.error("A pending plugin change failed", fields);
            failed.insert(change.plugin_id, error);
            continue;
        }
        deps.logger.info("Pending plugin change applied", fields);
        if change.change == PluginPendingChange::Remove && change.delete_data {
            delete_data(deps, records, plugin_id).await;
        }
    }
    failed
}

/// A removed plugin's stored data goes with it when the owner asked (brief 8.4).
async fn delete_data(deps: &PluginManagerDeps, records: &StateRecords, plugin_id: &str) {
    let refused = |error: &DomainError| {
        let fields = [
            ("pluginId", plugin_id.into()),
            ("error", error_field(error)),
        ];
        let logger = &deps.logger;
        logger.error("Cannot delete a removed plugin's data", fields);
    };
    if let Some(kv) = &deps.kv
        && let Err(error) = kv.delete_plugin(plugin_id).await
    {
        refused(&error);
    }
    if let Err(error) = records.remove(plugin_id).await {
        refused(&error);
    }
}
