//! The values of the columns that plugins add to listings.

use std::sync::Arc;

use fdash_domain::{DeviceKind, DomainError, DomainErrorCode, UserId, VfsPath};
use fdash_json::{Json, WireText};

use super::UseCaseDeps;
use crate::bounded_cache::BoundedCache;
use crate::plugins::{ColumnType, PluginCaller};
use crate::ports::{AccessAction, ComputeColumn, PluginColumnEntry};

/// The most entries one request computes (a screen of rows and a margin).
pub const MAX_COLUMN_BATCH: usize = 200;
/// Values kept, across plugins and columns.
const CACHE_SIZE: usize = 10_000;
/// Longest text of a cell, in UTF-16 units.
const MAX_CELL_UNITS: usize = 200;

/// A cell of a plugin column.
#[derive(Debug, Clone, PartialEq)]
pub enum PluginColumnValue {
    Text(WireText),
    /// A date is milliseconds since the epoch.
    Number(f64),
    None,
}

/// What a value was computed for.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct CellKey {
    column: Arc<ColumnKey>,
    path: VfsPath,
    size: Option<u64>,
    mtime_ms: i64,
}

#[derive(Debug, PartialEq, Eq, Hash)]
struct ColumnKey {
    caller: UserId,
    device: Option<DeviceKind>,
    plugin_id: String,
    version: String,
    column_id: String,
}

/// Values of a plugin's column for entries of the details list (brief 8.6, m5-plan item 10): the
/// client asks for the rows it shows, in batches, and never waits for them to show the listing.
/// Each path is read-checked and stated; values are cached by caller, plugin version, column, path,
/// size and modification time, so only new or changed entries reach the plugin, in one call within
/// the plugin call timeout. The caller is part of the key because the plugin computes as the caller
/// (its `user` store, the caller's settings): one user's value is never shown to another (M5-30), and the kind
/// of device is, because the settings may differ there (ADR-0053). A
/// value that does not fit the column's type is shown as none.
#[derive(Debug)]
pub struct ComputePluginColumn {
    deps: Arc<UseCaseDeps>,
    cache: BoundedCache<CellKey, PluginColumnValue>,
}

impl ComputePluginColumn {
    pub(super) fn new(deps: &Arc<UseCaseDeps>) -> Self {
        let (deps, cache) = (Arc::clone(deps), BoundedCache::new(CACHE_SIZE));
        Self { deps, cache }
    }

    pub async fn execute(
        &self,
        caller: &PluginCaller,
        plugin_id: &str,
        column_id: &str,
        paths: &[VfsPath],
    ) -> Result<Vec<PluginColumnValue>, DomainError> {
        let (deps, identity) = (&self.deps, &caller.identity);
        deps.check_plugin(identity, AccessAction::Control, plugin_id)
            .await?;
        if paths.len() > MAX_COLUMN_BATCH {
            let message = format!("At most {MAX_COLUMN_BATCH} entries at once");
            return Err(DomainError::new(DomainErrorCode::ValidationError, message));
        }
        let plugin = deps.plugins.get(plugin_id).await?;
        let refused = |code, message: String| {
            DomainError::new(code, message).with_details([("pluginId", plugin_id.into())])
        };
        let mut columns = plugin.columns.iter();
        let column = columns.find(|column| column.id == column_id);
        let column = column.ok_or_else(|| {
            let message = format!("Plugin '{plugin_id}' has no column '{column_id}'");
            refused(DomainErrorCode::NotFound, message)
        })?;
        if !plugin.plugin.is_active() {
            let message = format!("Plugin '{plugin_id}' is not enabled");
            return Err(refused(DomainErrorCode::PluginError, message));
        }
        let key = Arc::new(ColumnKey {
            caller: identity.id.clone(),
            device: caller.device,
            plugin_id: plugin_id.to_owned(),
            version: plugin.plugin.version.clone(),
            column_id: column_id.to_owned(),
        });
        let mut values = Vec::with_capacity(paths.len());
        let mut missing = Vec::new();
        for path in paths {
            let provider = deps.readable_provider(identity, path).await?;
            let entry = provider.stat(path).await?;
            let cell = CellKey {
                column: Arc::clone(&key),
                path: path.clone(),
                size: entry.size,
                mtime_ms: entry.mtime_ms,
            };
            let known = self.cache.get(&cell);
            if known.is_none() {
                let entry = PluginColumnEntry {
                    path: path.clone(),
                    kind: entry.kind,
                    size: entry.size,
                    mtime_ms: Some(entry.mtime_ms),
                };
                missing.push((cell, entry));
            }
            values.push(known);
        }
        let mut computed = Vec::new();
        if !missing.is_empty() {
            let (cells, entries): (Vec<_>, Vec<_>) = missing.into_iter().unzip();
            let expected = entries.len();
            let compute = ComputeColumn {
                column_id: column_id.to_owned(),
                entries,
            };
            let hosts = &deps.plugin_hosts;
            let answers = hosts.call(plugin_id, compute, caller).await?;
            if answers.len() != expected {
                let given = answers.len();
                let message =
                    format!("Plugin '{plugin_id}' answered {given} values for {expected} entries");
                return Err(refused(DomainErrorCode::PluginError, message));
            }
            for (cell, answer) in cells.into_iter().zip(answers) {
                let value = cell_of(column.column_type, answer);
                self.cache.insert(cell, value.clone());
                computed.push(value);
            }
        }
        // The missing ones were asked for in the order of the paths.
        let mut computed = computed.into_iter();
        let values = values.into_iter().map(|known| {
            let value = known.or_else(|| computed.next());
            value.unwrap_or(PluginColumnValue::None)
        });
        Ok(values.collect())
    }
}

/// A plugin's value as a cell of the column's type; anything else is none.
fn cell_of(column: ColumnType, value: Json) -> PluginColumnValue {
    match (column, value) {
        (ColumnType::Number | ColumnType::Date, Json::Number(number)) if number.is_finite() => {
            PluginColumnValue::Number(number)
        }
        (ColumnType::Text | ColumnType::Badge, Json::Text(text)) => {
            let units: Vec<_> = text.units().take(MAX_CELL_UNITS).collect();
            PluginColumnValue::Text(WireText::from_utf16(&units))
        }
        _ => PluginColumnValue::None,
    }
}
