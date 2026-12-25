//! What the plugin manager does with the package changes applied at the start.

use std::collections::HashMap;

use fdash_domain::DomainError;

use super::state_records::StateRecords;
use super::{PluginManagerDeps, PluginPendingChange};
use crate::ports::{AppliedPluginChange, PendingPluginChange, PluginStateRecord, error_field};

/// Logs the changes applied at this start, remembers where installed plugins came from, and deletes the data of removed plugins where the owner asked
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
        match &change.change {
            PluginPendingChange::Remove if change.delete_data => {
                delete_data(deps, records, plugin_id).await;
            }
            PluginPendingChange::Remove => {}
            PluginPendingChange::Install { version } | PluginPendingChange::Upgrade { version } => {
                note_source(deps, records, &change, version).await;
            }
        }
    }
    failed
}

/// Remembers where an installed plugin came from. A plugin of the same id from elsewhere left settings, data and
/// stored keys: the new one gets them only when the owner said so (ADR-0047, 4).
async fn note_source(
    deps: &PluginManagerDeps,
    records: &StateRecords,
    change: &PendingPluginChange,
    version: &str,
) {
    let plugin_id = change.plugin_id.as_str();
    let mut known = records.of(plugin_id);
    let is_upgrade = matches!(change.change, PluginPendingChange::Upgrade { .. });
    let before = match &known {
        Some(known) => Some(known.repository.clone()),
        // Installed before fdash wrote it down: an upload.
        None => is_upgrade.then_some(None),
    };
    let is_other = before.is_some_and(|before| before != change.repository);
    if is_other && !change.keep_data {
        if let Some(packages) = &deps.packages
            && let Err(error) = packages.delete_data(plugin_id).await
        {
            cannot_delete(deps, plugin_id, &error);
        }
        delete_data(deps, records, plugin_id).await;
        known = None;
    }
    let record = PluginStateRecord {
        installed_version: Some(version.to_owned()),
        repository: change.repository.clone(),
        ..known.unwrap_or_else(|| PluginStateRecord {
            id: plugin_id.to_owned(),
            enabled: true,
            disabled_by: None,
            reason: None,
            crash_count: 0,
            installed_version: None,
            repository: None,
        })
    };
    if let Err(error) = records.put(record).await {
        let fields = [
            ("pluginId", plugin_id.into()),
            ("error", error_field(&error)),
        ];
        let logger = &deps.logger;
        logger.error("Cannot store where a plugin came from", fields);
    }
}

fn cannot_delete(deps: &PluginManagerDeps, plugin_id: &str, error: &DomainError) {
    let fields = [
        ("pluginId", plugin_id.into()),
        ("error", error_field(error)),
    ];
    let logger = &deps.logger;
    logger.error("Cannot delete the data of a plugin", fields);
}

/// A removed plugin's stored data goes with it when the owner asked (brief 8.4).
async fn delete_data(deps: &PluginManagerDeps, records: &StateRecords, plugin_id: &str) {
    let refused = |error: &DomainError| cannot_delete(deps, plugin_id, error);
    if let Some(kv) = &deps.kv
        && let Err(error) = kv.delete_plugin(plugin_id).await
    {
        refused(&error);
    }
    if let Err(error) = records.remove(plugin_id).await {
        refused(&error);
    }
}
