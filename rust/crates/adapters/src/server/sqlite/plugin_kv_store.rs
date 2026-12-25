//! The key-value data of plugins in SQLite.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use async_trait::async_trait;
use fdash_application::ports::{PluginKvScope, PluginKvStore};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::{Json, WireText};
use rusqlite::{Connection, OptionalExtension as _, params_from_iter};

use super::database::{SqliteDatabase, SqliteError};

/// Plugin key-value data in the `plugin_kv` table (brief 10.3, ADR-0020). Values are stored as JSON
/// text; the server is the only writer (principle 5).
#[derive(Debug)]
pub struct SqlitePluginKvStore {
    database: Arc<SqliteDatabase>,
    /// The bytes each plugin stored, counted when it first writes: to count them at every write takes long for
    /// a plugin with many entries. Only the thread of the database changes them.
    totals: Arc<Mutex<HashMap<String, u64>>>,
}

impl SqlitePluginKvStore {
    pub fn new(database: Arc<SqliteDatabase>) -> Self {
        Self {
            database,
            totals: Arc::default(),
        }
    }
}

#[async_trait]
impl PluginKvStore for SqlitePluginKvStore {
    async fn get(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        key: &WireText,
    ) -> Result<Option<Json>, DomainError> {
        let entry = entry(plugin_id, scope, key);
        let read = self.database.run(move |connection| {
            let mut select = connection.prepare_cached(
                "SELECT value_json FROM plugin_kv
                 WHERE plugin_id = ?1 AND scope = ?2 AND owner_id = ?3 AND key = ?4",
            )?;
            select
                .query_row(entry, |row| row.get::<_, String>(0))
                .optional()
        });
        let text = read.await.map_err(unusable)?;
        let value = text.map(|text| Json::parse(&text)).transpose();
        value.map_err(|error| unusable(SqliteError::new(error.to_string())))
    }

    async fn set(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        key: &WireText,
        value: Json,
        max_total_bytes: u64,
    ) -> Result<bool, DomainError> {
        let entry = entry(plugin_id, scope, key);
        let value = value.to_text();
        let totals = Arc::clone(&self.totals);
        let write = self.database.run(move |connection| {
            let [plugin_id, .., key] = &entry;
            let new = (key.len() + value.len()) as u64;
            let old = size_of(connection, &entry)?;
            let known = totals
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .get(plugin_id)
                .copied();
            let total = known.map_or_else(|| total_of(connection, plugin_id), Ok)?;
            let total = total.saturating_sub(old).saturating_add(new);
            if new > old && total > max_total_bytes {
                return Ok(false);
            }
            let mut insert = connection.prepare_cached(
                "INSERT INTO plugin_kv (plugin_id, scope, owner_id, key, value_json)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (plugin_id, scope, owner_id, key)
                   DO UPDATE SET value_json = excluded.value_json",
            )?;
            let [plugin_id, scope, owner_id, key] = &entry;
            insert.execute([plugin_id, scope, owner_id, key, &value])?;
            let mut totals = totals.lock().unwrap_or_else(PoisonError::into_inner);
            totals.insert(plugin_id.clone(), total);
            Ok(true)
        });
        write.await.map_err(unusable)
    }

    async fn delete(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        key: &WireText,
    ) -> Result<(), DomainError> {
        let entry = entry(plugin_id, scope, key);
        let totals = Arc::clone(&self.totals);
        let delete = self.database.run(move |connection| {
            let old = size_of(connection, &entry)?;
            connection.execute(
                "DELETE FROM plugin_kv
                 WHERE plugin_id = ?1 AND scope = ?2 AND owner_id = ?3 AND key = ?4",
                params_from_iter(&entry),
            )?;
            let mut totals = totals.lock().unwrap_or_else(PoisonError::into_inner);
            let [plugin_id, ..] = &entry;
            if let Some(total) = totals.get_mut(plugin_id) {
                *total = total.saturating_sub(old);
            }
            Ok(())
        });
        delete.await.map_err(unusable)
    }

    async fn delete_plugin(&self, plugin_id: &str) -> Result<(), DomainError> {
        let plugin_id = plugin_id.to_owned();
        let totals = Arc::clone(&self.totals);
        let delete = self.database.run(move |connection| {
            connection.execute("DELETE FROM plugin_kv WHERE plugin_id = ?1", [&plugin_id])?;
            let mut totals = totals.lock().unwrap_or_else(PoisonError::into_inner);
            totals.remove(&plugin_id);
            Ok(())
        });
        delete.await.map_err(unusable)
    }

    async fn list(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        prefix: Option<&WireText>,
    ) -> Result<Vec<WireText>, DomainError> {
        let (scope, owner_id) = names_of(scope);
        let scope = [plugin_id.to_owned(), scope, owner_id];
        let list = self.database.run(move |connection| {
            let mut select = connection.prepare_cached(
                "SELECT key FROM plugin_kv WHERE plugin_id = ?1 AND scope = ?2 AND owner_id = ?3
                 ORDER BY key",
            )?;
            let keys = select.query_map(scope, |row| row.get(0))?;
            keys.collect::<rusqlite::Result<Vec<String>>>()
        });
        let mut keys = list.await.map_err(unusable)?;
        if let Some(prefix) = prefix {
            // Filtered here, not with LIKE, so `%` and `_` in a prefix have no special meaning. A stored
            // key is Unicode, so no key starts with a text that is not.
            keys.retain(|key| {
                prefix
                    .as_str()
                    .is_some_and(|prefix| key.starts_with(prefix))
            });
        }
        Ok(keys.into_iter().map(WireText::from).collect())
    }
}

/// The bytes of one entry with its key; 0 when it is not there.
fn size_of(connection: &Connection, entry: &[String; 4]) -> rusqlite::Result<u64> {
    let mut select = connection.prepare_cached(
        "SELECT octet_length(key) + octet_length(value_json) FROM plugin_kv
         WHERE plugin_id = ?1 AND scope = ?2 AND owner_id = ?3 AND key = ?4",
    )?;
    let size = select.query_row(params_from_iter(entry), |row| row.get::<_, i64>(0));
    Ok(size.optional()?.map_or(0, i64::unsigned_abs))
}

/// The bytes of all entries of a plugin with their keys.
fn total_of(connection: &Connection, plugin_id: &str) -> rusqlite::Result<u64> {
    let total = connection.query_row(
        "SELECT COALESCE(SUM(octet_length(key) + octet_length(value_json)), 0) FROM plugin_kv
         WHERE plugin_id = ?1",
        [plugin_id],
        |row| row.get::<_, i64>(0),
    );
    total.map(i64::unsigned_abs)
}

/// The columns of the primary key.
fn entry(plugin_id: &str, scope: &PluginKvScope, key: &WireText) -> [String; 4] {
    let (scope, owner_id) = names_of(scope);
    let key = key.to_string_lossy().into_owned();
    [plugin_id.to_owned(), scope, owner_id, key]
}

/// The `scope` and `owner_id` columns.
fn names_of(scope: &PluginKvScope) -> (String, String) {
    match scope {
        PluginKvScope::Global => ("global".to_owned(), String::new()),
        PluginKvScope::User(id) => ("user".to_owned(), id.to_string()),
    }
}

/// A plugin acts on a store that takes no changes as on a read-only disk. For the jobs it stays a failure of
/// the server.
fn unusable(error: SqliteError) -> DomainError {
    let is_read_only = error.is_read_only();
    let error = error.into_domain("The plugin data could not be used");
    DomainError {
        code: if is_read_only {
            DomainErrorCode::PermissionDenied
        } else {
            error.code
        },
        ..error
    }
}

#[cfg(test)]
mod tests {
    use DomainErrorCode as Code;
    use tokio::runtime::Builder;

    use super::*;

    #[test]
    fn a_full_disk_a_read_only_and_a_held_database_are_told() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("fdash.db");
        let database = Arc::new(SqliteDatabase::open(&file).unwrap());
        let store = SqlitePluginKvStore::new(Arc::clone(&database));
        let runtime = Builder::new_current_thread().build().unwrap();
        let refused = |setting: &'static str| {
            runtime.block_on(async {
                let set = database.run(move |connection| connection.execute_batch(setting));
                set.await.unwrap();
                let (scope, key) = (PluginKvScope::Global, "a".into());
                let value = "x".repeat(1_000_000).as_str().into();
                let written = store.set("p", &scope, &key, value, u64::MAX);
                written.await.unwrap_err()
            })
        };
        let full = refused("PRAGMA max_page_count = 1");
        assert_eq!(full.code, Code::NoSpace);

        let read_only = refused("PRAGMA query_only = 1");
        assert_eq!(read_only.code, Code::PermissionDenied);
        // For the other stores in the database nobody was refused: the server failed.
        let write = database.run(|connection| connection.execute("DELETE FROM jobs", []));
        let failed = runtime.block_on(write).unwrap_err().into_domain("no");
        assert_eq!(failed.code, Code::IoError);

        let other = Connection::open(&file).unwrap();
        other.execute_batch("BEGIN IMMEDIATE").unwrap();
        let held = refused("PRAGMA query_only = 0; PRAGMA busy_timeout = 0");
        assert_eq!(held.code, Code::IoError);
        let reason = held.details.unwrap().get("reason").cloned();
        assert_eq!(reason, Some("EBUSY".into()));
    }
}
