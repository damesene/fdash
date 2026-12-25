//! The list of plugins with the changes that wait for the next start.

use std::collections::HashMap;
use std::sync::Arc;

use fdash_domain::{DomainError, Plugin, PluginSource, PluginStatus};

use super::catalog::{CatalogEntry, bare_view};
use super::{PluginManifestInfo, PluginView};
use crate::ports::PendingPluginChange;

/// The catalog with the changes staged for the next start (brief 8.4): each plugin shows its pending
/// change and, when applying it at the last start failed, the error. A new plugin whose installation
/// is staged is listed as well, `Disabled` and marked `staged`: nothing of it runs or is shown before
/// the restart. Entries of an earlier call (`staged` ones, old pending fields) are replaced, so the
/// function can be applied again after every change.
pub(super) fn with_pending_changes(
    entries: Vec<CatalogEntry>,
    pending: &[PendingPluginChange],
    errors: &HashMap<String, DomainError>,
) -> Vec<CatalogEntry> {
    let present = entries.into_iter().filter(|entry| !entry.staged);
    let mut result: Vec<_> = present
        .map(|mut entry| {
            let change = pending.iter().find(|change| change.plugin_id == entry.id());
            set_change(&mut entry, change, errors);
            entry
        })
        .collect();
    for change in pending {
        let is_listed = result.iter().any(|entry| entry.id() == change.plugin_id);
        if let Some(manifest) = change.manifest.as_ref().filter(|_| !is_listed) {
            let mut entry = CatalogEntry {
                view: Arc::new(PluginView {
                    repository: change.repository.clone(),
                    ..staged_view(manifest)
                }),
                manifest: None,
                location: String::new(),
                staged: true,
            };
            set_change(&mut entry, Some(change), errors);
            result.push(entry);
        }
    }
    result
}

fn staged_view(manifest: &PluginManifestInfo) -> PluginView {
    let plugin = Plugin {
        id: manifest.id.clone(),
        version: manifest.version.clone(),
        source: PluginSource::Installed,
        status: PluginStatus::Disabled,
        reason: None,
    };
    PluginView {
        name: manifest.name.clone(),
        description: manifest.description.clone(),
        ..bare_view(plugin, manifest.permissions.clone())
    }
}

fn set_change(
    entry: &mut CatalogEntry,
    change: Option<&PendingPluginChange>,
    errors: &HashMap<String, DomainError>,
) {
    let error = change.and_then(|change| errors.get(&change.plugin_id));
    let view = Arc::make_mut(&mut entry.view);
    view.pending = change.map(|change| change.change.clone());
    view.pending_error = error.cloned();
}
