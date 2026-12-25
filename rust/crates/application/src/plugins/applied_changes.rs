//! What the plugin manager does with the package changes applied at the start.

use std::collections::HashMap;

use fdash_domain::DomainError;

use super::state_records::StateRecords;
use super::{PluginManagerDeps, PluginPendingChange};
use crate::ports::{
    AppliedPluginChange, DisabledBy, PendingPluginChange, PluginStateRecord, error_field,
};

/// What the start could not do.
#[derive(Debug, Default)]
pub(super) struct Unapplied {
    /// The errors of the changes that stay pending, by plugin id.
    pub(super) failed: HashMap<String, DomainError>,
    /// Why an installed plugin must not run yet, by plugin id: whose data it would find is not settled.
    pub(super) held: HashMap<String, String>,
}

/// Logs the changes applied at this start, remembers where installed plugins came from, and deletes data that goes
/// with them. Only then is a change finished; one that is not comes again at the next start, and doing it twice changes
/// nothing.
pub(super) async fn note_applied(
    deps: &PluginManagerDeps,
    records: &StateRecords,
    applied: Vec<AppliedPluginChange>,
) -> Unapplied {
    let mut unapplied = Unapplied::default();
    for AppliedPluginChange {
        change,
        error,
        is_in_place,
    } in applied
    {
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
            if is_in_place {
                let reason = unfinished(&error);
                unapplied.held.insert(change.plugin_id, reason);
            } else {
                unapplied.failed.insert(change.plugin_id, error);
            }
            continue;
        }
        let noted = match &change.change {
            PluginPendingChange::Remove if change.delete_data => {
                delete_stored(deps, records, plugin_id).await
            }
            PluginPendingChange::Remove => keep_source(records, plugin_id).await,
            PluginPendingChange::Install { version } | PluginPendingChange::Upgrade { version } => {
                note_source(deps, records, &change, version).await
            }
        };
        if let Err(error) = noted {
            let fields = fields.into_iter().chain([("error", error_field(&error))]);
            let message = "A plugin change is not finished; the next start tries again";
            deps.logger.error(message, fields);
            if change.change != PluginPendingChange::Remove {
                let reason = unfinished(&error);
                unapplied.held.insert(change.plugin_id, reason);
            }
            continue;
        }
        deps.logger
            .info("Pending plugin change applied", fields.clone());
        if let Some(packages) = &deps.packages
            && let Err(error) = packages.finish_applied(plugin_id).await
        {
            let fields = fields.into_iter().chain([("error", error_field(&error))]);
            let message = "The rest of a plugin change stays until the next start";
            deps.logger.warn(message, fields);
        }
    }
    unapplied
}

fn unfinished(error: &DomainError) -> String {
    format!(
        "Its installation could not be finished: {}. fdash tries again at the next start.",
        error.message
    )
}

/// Remembers where an installed plugin came from. A plugin of the same id from elsewhere left settings, data and
/// stored keys: the new one gets them only when the owner said so (ADR-0047, 4). The record changes last, as it says whose
/// data is there.
async fn note_source(
    deps: &PluginManagerDeps,
    records: &StateRecords,
    change: &PendingPluginChange,
    version: &str,
) -> Result<(), DomainError> {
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
        if let Some(packages) = &deps.packages {
            packages.delete_data(plugin_id).await?;
        }
        if let Some(kv) = &deps.kv {
            kv.delete_plugin(plugin_id).await?;
        }
        // What the owner switched off stays off. The crashes were those of the other plugin.
        known = known.filter(|known| known.disabled_by != Some(DisabledBy::Crashes));
    }
    let record = PluginStateRecord {
        installed_version: Some(version.to_owned()),
        repository: change.repository.clone(),
        ..known.unwrap_or_else(|| uploaded(plugin_id))
    };
    records.put(record).await
}

/// The data of a removed plugin stays: also remembers whose it is when nothing was written down about the plugin.
async fn keep_source(records: &StateRecords, plugin_id: &str) -> Result<(), DomainError> {
    match records.of(plugin_id) {
        Some(_) => Ok(()),
        None => records.put(uploaded(plugin_id)).await,
    }
}

/// The record of an enabled plugin that came by an upload.
fn uploaded(plugin_id: &str) -> PluginStateRecord {
    PluginStateRecord {
        id: plugin_id.to_owned(),
        enabled: true,
        disabled_by: None,
        reason: None,
        crash_count: 0,
        installed_version: None,
        repository: None,
    }
}

/// A removed plugin's stored data goes with it when the owner asked (brief 8.4).
async fn delete_stored(
    deps: &PluginManagerDeps,
    records: &StateRecords,
    plugin_id: &str,
) -> Result<(), DomainError> {
    if let Some(kv) = &deps.kv {
        kv.delete_plugin(plugin_id).await?;
    }
    records.remove(plugin_id).await
}
