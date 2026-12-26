//! Port: keeps the last index of each plugin repository.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::DomainError;

use super::PluginIndex;

/// An index as it was read last.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct StoredIndex {
    /// The id of the repository.
    pub(crate) repository: String,
    /// The link it was read from.
    pub(crate) url: String,
    pub(crate) etag: Option<String>,
    /// When it was read or confirmed (milliseconds since the epoch).
    pub(crate) read_at: i64,
    pub(crate) index: PluginIndex,
}

/// The last index of each repository (`plugins/repositories.json`), so that the page works without a connection.
/// It is only a copy: what cannot be read is logged and counts as nothing, and the next save replaces it.
#[async_trait]
pub(crate) trait PluginIndexStore: fmt::Debug + Send + Sync {
    async fn load(&self) -> Vec<StoredIndex>;

    /// Replaces all of them.
    async fn save(&self, indexes: Vec<StoredIndex>) -> Result<(), DomainError>;
}
