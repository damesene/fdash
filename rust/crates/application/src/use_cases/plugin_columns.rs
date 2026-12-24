//! Counterpart of `packages/application/src/use-cases/plugin-columns.ts`.

use fdash_domain::{DomainError, UserIdentity, VfsPath};
use fdash_json::WireText;

use super::not_ported::not_ported;

/// The most entries one request computes (a screen of rows and a margin).
pub const MAX_COLUMN_BATCH: usize = 200;

/// A cell of a plugin column.
#[derive(Debug, Clone, PartialEq)]
pub enum PluginColumnValue {
    Text(WireText),
    /// A date is milliseconds since the epoch.
    Number(f64),
    None,
}

use_case! {
    /// Values of a plugin's column for entries of the details list (brief 8.6, m5-plan item 10): the
    /// client asks for the rows it shows, in batches, and never waits for them to show the listing.
    /// Each path is read-checked and stated; values are cached by caller, plugin version, column, path,
    /// size and modification time, so only new or changed entries reach the plugin, in one call within
    /// the plugin call timeout. The caller is part of the key because the plugin computes as the caller
    /// (its `user` store, the caller's settings): one user's value is never shown to another (M5-30). A
    /// value that does not fit the column's type is shown as none.
    ComputePluginColumn
}

impl ComputePluginColumn {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
        column_id: &str,
        paths: &[VfsPath],
    ) -> Result<Vec<PluginColumnValue>, DomainError> {
        let inputs = (&self.deps, identity, plugin_id, column_id, paths);
        not_ported("ComputePluginColumn", inputs).await
    }
}
