//! Port: stores the key-value data of plugins.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{DomainError, UserId};
use fdash_json::{Json, WireText};

/// The scope of a plugin key-value entry (ADR-0020): shared by every user of the instance, or one
/// user's own.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum PluginKvScope {
    Global,
    User(UserId),
}

/// Key-value data of plugins (brief 10.3 `plugin_kv`), isolated per plugin and scope. Values are JSON
/// values. Only the server writes it (principle 5); plugins reach it through their host imports.
#[async_trait]
pub trait PluginKvStore: fmt::Debug + Send + Sync {
    /// The value, or `None` when the key is absent.
    async fn get(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        key: &WireText,
    ) -> Result<Option<Json>, DomainError>;

    /// Whether it was written: not when all entries of the plugin, in every scope and with their keys, would
    /// have more than `max_total_bytes` and this one grows. So a plugin over the limit can still shrink.
    async fn set(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        key: &WireText,
        value: Json,
        max_total_bytes: u64,
    ) -> Result<bool, DomainError>;

    /// Removing an absent key is not an error.
    async fn delete(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        key: &WireText,
    ) -> Result<(), DomainError>;

    /// Removes every entry of the plugin in every scope (a removal that deletes its data, brief 8.4).
    async fn delete_plugin(&self, plugin_id: &str) -> Result<(), DomainError>;

    /// Keys of the scope, sorted, optionally only those starting with `prefix`.
    async fn list(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        prefix: Option<&WireText>,
    ) -> Result<Vec<WireText>, DomainError>;
}
