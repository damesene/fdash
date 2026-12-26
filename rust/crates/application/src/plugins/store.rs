//! The key-value data and settings that plugin code may read and write, with their limits.

use std::sync::{Arc, OnceLock};

use async_trait::async_trait;
use fdash_domain::{DeviceKind, DomainError, DomainErrorCode, FormSchema};
use fdash_json::{Json, JsonObject, WireText, from_integer};

use super::{PluginStoreAccess, PluginStoreCaller, PluginStoreRequest, StoreScope};
use crate::ports::{PluginKvScope, PluginKvStore, PluginRegistry, PluginSettingsRepository};

/// Limits that keep one plugin from filling the database (decisions log "M5: plugin KV limits"). A key
/// is counted in UTF-16 code units (the length of a JavaScript string), so one of characters outside
/// the BMP holds fewer characters.
pub const MAX_PLUGIN_KEY_UNITS: usize = 256;
pub const MAX_PLUGIN_VALUE_BYTES: usize = 64 * 1024;
/// All values of a plugin with their keys, of every user and the global ones.
pub const MAX_PLUGIN_STORE_BYTES: u64 = 64 * 1024 * 1024;

/// Plugin key-value data and settings for plugin code (brief 8.5 `t.kv`, `t.settings`): `User` scope
/// is the caller's, `Global` the instance's. The plugin id comes from the process the request arrived
/// on, never from the plugin, so a plugin reaches only its own data.
#[derive(Debug)]
pub struct PluginStore {
    kv: Arc<dyn PluginKvStore>,
    settings: Arc<dyn PluginSettingsRepository>,
    /// Knows which settings are secret; made after the plugin hosts, which need this store.
    plugins: OnceLock<Arc<dyn PluginRegistry>>,
}

impl PluginStore {
    pub fn new(kv: Arc<dyn PluginKvStore>, settings: Arc<dyn PluginSettingsRepository>) -> Self {
        Self {
            kv,
            settings,
            plugins: OnceLock::new(),
        }
    }

    /// Gives the store the plugins with their settings, once. Until then a plugin gets the values of Everywhere on
    /// every device: what a set has may be a secret now.
    pub fn connect(&self, plugins: Arc<dyn PluginRegistry>) {
        // A second registry would be a mistake of the composition; the first one stays.
        let _ = self.plugins.set(plugins);
    }

    /// The values a plugin gets on a device. A field of a set that became a secret after it was stored there does
    /// not count: a secret is the same for every device (ADR-0053).
    async fn settings_on(
        &self,
        plugin_id: &str,
        device: Option<DeviceKind>,
    ) -> Result<JsonObject, DomainError> {
        let stored = self.settings.get(plugin_id).await?.value;
        let (Some(_), Some(plugins)) = (device, self.plugins.get()) else {
            return Ok(stored.values);
        };
        let plugin = plugins.get(plugin_id).await?;
        let secrets = plugin.settings.iter().flat_map(FormSchema::secret_fields);
        Ok(stored.only_everywhere(secrets).on_device(device))
    }
}

#[async_trait]
impl PluginStoreAccess for PluginStore {
    async fn handle(
        &self,
        caller: &PluginStoreCaller,
        request: PluginStoreRequest,
    ) -> Result<Option<Json>, DomainError> {
        let plugin_id = caller.plugin_id.as_str();
        let scope = |scope| match scope {
            StoreScope::Global => PluginKvScope::Global,
            StoreScope::User => PluginKvScope::User(caller.user_id.clone()),
        };
        match request {
            PluginStoreRequest::SettingsGet => {
                let settings = self.settings_on(plugin_id, caller.device).await?;
                Ok(Some(Json::Object(settings)))
            }
            PluginStoreRequest::KvGet { scope: of, key } => {
                check_key(&key)?;
                self.kv.get(plugin_id, &scope(of), &key).await
            }
            PluginStoreRequest::KvSet {
                scope: of,
                key,
                value,
            } => {
                check_key(&key)?;
                check_value(&value)?;
                let scope = scope(of);
                let kv = &self.kv;
                let set = kv.set(plugin_id, &scope, &key, value, MAX_PLUGIN_STORE_BYTES);
                if set.await? {
                    return Ok(None);
                }
                let message =
                    format!("A plugin may store at most {MAX_PLUGIN_STORE_BYTES} bytes in all");
                let code = DomainErrorCode::ValidationError;
                Err(DomainError::new(code, message))
            }
            PluginStoreRequest::KvDelete { scope: of, key } => {
                check_key(&key)?;
                self.kv.delete(plugin_id, &scope(of), &key).await?;
                Ok(None)
            }
            PluginStoreRequest::KvList { scope: of, prefix } => {
                let keys = self.kv.list(plugin_id, &scope(of), prefix.as_ref()).await?;
                Ok(Some(Json::List(keys.into_iter().map(Json::Text).collect())))
            }
        }
    }
}

fn check_key(key: &WireText) -> Result<(), DomainError> {
    let length = key.units().count();
    if (1..=MAX_PLUGIN_KEY_UNITS).contains(&length) {
        return Ok(());
    }
    let message = format!("A key has 1 to {MAX_PLUGIN_KEY_UNITS} UTF-16 code units");
    Err(refused(message, "length", length))
}

fn check_value(value: &Json) -> Result<(), DomainError> {
    let size = value.to_text().len();
    if size <= MAX_PLUGIN_VALUE_BYTES {
        return Ok(());
    }
    let message = format!("A value may have at most {MAX_PLUGIN_VALUE_BYTES} bytes");
    Err(refused(message, "size", size))
}

fn refused(message: String, name: &str, count: usize) -> DomainError {
    let count = Json::Number(from_integer(i64::try_from(count).unwrap_or(i64::MAX)));
    DomainError::new(DomainErrorCode::ValidationError, message).with_details([(name, count)])
}
