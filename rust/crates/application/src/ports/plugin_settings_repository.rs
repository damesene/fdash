//! Counterpart of `packages/application/src/ports/plugin-settings-repository.ts`.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::DomainError;
use fdash_json::{JsonObject, WireText};

use crate::Revisioned;

/// The stored values of one plugin's settings, by field.
pub type PluginSettingsValues = JsonObject;

/// A change of stored settings: fields to set and fields to remove (back to their default).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PluginSettingsChange {
    pub set: PluginSettingsValues,
    pub remove: Vec<WireText>,
}

/// Settings of a plugin (brief 10.2: `/config/plugin-data/<id>/settings.json`), with a revision
/// (ADR-0019): 0 while nothing is stored, one more with every change. The caller validates values
/// against the plugin's settings schema. Values marked secret are stored like the others but never
/// returned to the browser (enforced by the use cases); plugin code reads all of them through
/// `settings.get`. A plugin without stored settings has an empty object.
#[async_trait]
pub trait PluginSettingsRepository: fmt::Debug + Send + Sync {
    async fn get(&self, plugin_id: &str) -> Result<Revisioned<PluginSettingsValues>, DomainError>;

    /// Applies a change based on `base_revision`; `CONFLICT` with `details.currentRevision` when the
    /// stored settings changed meanwhile, and nothing is written.
    async fn update(
        &self,
        plugin_id: &str,
        change: PluginSettingsChange,
        base_revision: u64,
    ) -> Result<Revisioned<PluginSettingsValues>, DomainError>;
}
