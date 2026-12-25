//! Port: stores which plugins are enabled.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{DomainError, text_enum};

use crate::Revisioned;

text_enum! {
    /// Who switched a plugin off.
    DisabledBy {
        Owner = "owner",
        /// The core, after repeated crashes (brief 8.10).
        Crashes = "crashes",
    }
}

/// What the core remembers about a plugin between starts (brief 10.2). A plugin without a record is
/// enabled. A failed plugin is never stored: it is found again at every start from the package.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginStateRecord {
    pub id: String,
    pub enabled: bool,
    pub disabled_by: Option<DisabledBy>,
    pub reason: Option<String>,
    /// Crashes within the window that led to the automatic disabling; 0 otherwise.
    pub crash_count: u32,
    /// For installed plugins: the version folder in use (`plugins/<id>/<version>/`).
    pub installed_version: Option<String>,
    /// The plugin repository it was installed from; absent for an uploaded package (ADR-0047, 4).
    pub repository: Option<String>,
}

/// Global plugin state, one document with one revision (`plugins/state.json`, ADR-0018, ADR-0019).
/// Records of plugins that are gone are kept until their data is deleted, so
/// that data is never given to a plugin of the same id from elsewhere.
///
/// Errors: `CONFLICT` (`details.currentRevision`) when `base_revision` is stale; `IO_ERROR` when the
/// file cannot be read, is invalid or cannot be written (the server never overwrites an invalid
/// file).
#[async_trait]
pub trait PluginStateRepository: fmt::Debug + Send + Sync {
    /// The stored records; an empty list at revision 0 when nothing was stored yet.
    async fn load(&self) -> Result<Revisioned<Vec<PluginStateRecord>>, DomainError>;

    async fn replace(
        &self,
        records: Vec<PluginStateRecord>,
        base_revision: u64,
    ) -> Result<Revisioned<Vec<PluginStateRecord>>, DomainError>;
}
