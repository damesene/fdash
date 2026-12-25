//! Port: stores the settings of plugins.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::DomainError;

use crate::{Revisioned, SettingsDocument};

/// Settings of a plugin (brief 10.2: `/config/plugin-data/<id>/settings.json`), with a revision
/// (ADR-0019): 0 while nothing is stored, one more with every change. The caller checks values
/// against the plugin's settings schema. Values marked secret are stored like the others but never
/// returned to the browser (enforced by the use cases); plugin code reads all of them through
/// `settings.get`. A plugin without stored settings has an empty document.
#[async_trait]
pub trait PluginSettingsRepository: fmt::Debug + Send + Sync {
    async fn get(&self, plugin_id: &str) -> Result<Revisioned<SettingsDocument>, DomainError>;

    /// Replaces the document when the stored revision is `base_revision`, the one it was made from; otherwise
    /// `CONFLICT` with `details.currentRevision`, and nothing is written.
    async fn save(
        &self,
        plugin_id: &str,
        settings: SettingsDocument,
        base_revision: u64,
    ) -> Result<Revisioned<SettingsDocument>, DomainError>;
}
