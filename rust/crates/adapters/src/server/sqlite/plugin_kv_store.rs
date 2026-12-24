//! Counterpart of `packages/adapters-node/src/persistence/sqlite/sqlite-plugin-kv-store.ts`.

use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::ports::{PluginKvScope, PluginKvStore};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::{Json, WireText};
use rusqlite::OptionalExtension as _;

use super::database::{SqliteDatabase, SqliteError};

/// Plugin key-value data in the `plugin_kv` table (brief 10.3, ADR-0020). Values are stored as JSON
/// text; the server is the only writer (principle 5).
#[derive(Debug)]
pub struct SqlitePluginKvStore {
    database: Arc<SqliteDatabase>,
}

impl SqlitePluginKvStore {
    pub fn new(database: Arc<SqliteDatabase>) -> Self {
        Self { database }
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
        value.map_err(|error| unusable(SqliteError(error.to_string())))
    }

    async fn set(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        key: &WireText,
        value: Json,
    ) -> Result<(), DomainError> {
        let [plugin_id, scope, owner_id, key] = entry(plugin_id, scope, key);
        let write = self.database.run(move |connection| {
            let mut insert = connection.prepare_cached(
                "INSERT INTO plugin_kv (plugin_id, scope, owner_id, key, value_json)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (plugin_id, scope, owner_id, key)
                   DO UPDATE SET value_json = excluded.value_json",
            )?;
            insert.execute([plugin_id, scope, owner_id, key, value.to_text()])
        });
        write.await.map(drop).map_err(unusable)
    }

    async fn delete(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        key: &WireText,
    ) -> Result<(), DomainError> {
        let entry = entry(plugin_id, scope, key);
        let delete = self.database.run(move |connection| {
            connection.execute(
                "DELETE FROM plugin_kv
                 WHERE plugin_id = ?1 AND scope = ?2 AND owner_id = ?3 AND key = ?4",
                entry,
            )
        });
        delete.await.map(drop).map_err(unusable)
    }

    async fn delete_plugin(&self, plugin_id: &str) -> Result<(), DomainError> {
        let plugin_id = plugin_id.to_owned();
        let delete = self.database.run(move |connection| {
            connection.execute("DELETE FROM plugin_kv WHERE plugin_id = ?1", [plugin_id])
        });
        delete.await.map(drop).map_err(unusable)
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

fn unusable(error: SqliteError) -> DomainError {
    let message = "The plugin data could not be used";
    DomainError::new(DomainErrorCode::IoError, message).with_details([("reason", error.0.into())])
}
