//! Plugin packages, state and settings in memory; the plugin hosts are in `plugin_host_pool.rs`.

use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;

use async_trait::async_trait;
use fdash_domain::{DomainError, PluginId, PluginSource};
use fdash_json::{Json, WireText};

use super::recording::lock;
use super::settings::changed_elsewhere;
use crate::Revisioned;
use crate::plugins::{
    PluginCapabilities, PluginContributions, PluginEntry, PluginFileAccess, PluginManifestInfo,
    PluginPermissions, PluginRuntime,
};
use crate::ports::{
    DiscoveredPlugin, PluginDiscovery, PluginKvScope, PluginKvStore, PluginSettingsChange,
    PluginSettingsRepository, PluginSettingsValues, PluginStateRecord, PluginStateRepository,
};

/// A valid manifest with nothing contributed.
///
/// # Panics
/// When `id` is not a plugin id.
pub fn test_manifest(id: &str) -> PluginManifestInfo {
    PluginManifestInfo {
        id: PluginId::parse(id).expect("a plugin id"),
        name: id.into(),
        version: "1.0.0".to_owned(),
        api: "^0.1.0".to_owned(),
        description: None,
        entry: PluginEntry {
            server: Some("server.js".to_owned()),
            runtime: PluginRuntime::Js,
        },
        capabilities: PluginCapabilities::default(),
        activation: Vec::new(),
        permissions: PluginPermissions {
            fs: PluginFileAccess::None,
            network: Vec::new(),
        },
        contributes: PluginContributions::default(),
    }
}

/// A valid package of `manifest` at `/plugins/<id>`.
pub fn discovered(manifest: PluginManifestInfo, source: PluginSource) -> DiscoveredPlugin {
    DiscoveredPlugin {
        source,
        location: format!("/plugins/{}", manifest.id),
        package: Ok(manifest),
    }
}

/// Packages fixed by the test.
#[derive(Debug, Default)]
pub struct InMemoryPluginDiscovery(pub Vec<DiscoveredPlugin>);

#[async_trait]
impl PluginDiscovery for InMemoryPluginDiscovery {
    async fn discover(&self) -> Vec<DiscoveredPlugin> {
        self.0.clone()
    }
}

/// Plugin state in memory with the revision rule of the JSON adapter.
#[derive(Debug, Default)]
pub struct InMemoryPluginStateRepository(Mutex<Revisioned<Vec<PluginStateRecord>>>);

impl InMemoryPluginStateRepository {
    pub fn new(records: Vec<PluginStateRecord>) -> Self {
        let revision = u64::from(!records.is_empty());
        let value = records;
        Self(Mutex::new(Revisioned { value, revision }))
    }

    pub fn records(&self) -> Vec<PluginStateRecord> {
        lock(&self.0).value.clone()
    }
}

#[async_trait]
impl PluginStateRepository for InMemoryPluginStateRepository {
    async fn load(&self) -> Result<Revisioned<Vec<PluginStateRecord>>, DomainError> {
        Ok(lock(&self.0).clone())
    }

    async fn replace(
        &self,
        records: Vec<PluginStateRecord>,
        base_revision: u64,
    ) -> Result<Revisioned<Vec<PluginStateRecord>>, DomainError> {
        let mut stored = lock(&self.0);
        if stored.revision != base_revision {
            return Err(changed_elsewhere(stored.revision));
        }
        stored.value = records;
        stored.revision += 1;
        Ok(stored.clone())
    }
}

/// Plugin key-value data in memory, keyed like the `plugin_kv` table.
#[derive(Debug, Default)]
pub struct InMemoryPluginKvStore(Mutex<HashMap<String, Scopes>>);

type Scopes = HashMap<PluginKvScope, BTreeMap<WireText, Json>>;

impl InMemoryPluginKvStore {
    fn look<T>(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        look: impl FnOnce(&mut BTreeMap<WireText, Json>) -> T,
    ) -> T {
        let mut plugins = lock(&self.0);
        let scopes = plugins.entry(plugin_id.to_owned()).or_default();
        look(scopes.entry(scope.clone()).or_default())
    }
}

#[async_trait]
impl PluginKvStore for InMemoryPluginKvStore {
    async fn get(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        key: &WireText,
    ) -> Result<Option<Json>, DomainError> {
        Ok(self.look(plugin_id, scope, |values| values.get(key).cloned()))
    }

    async fn set(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        key: &WireText,
        value: Json,
        max_total_bytes: u64,
    ) -> Result<bool, DomainError> {
        let size =
            |key: &WireText, value: &Json| key.to_string_lossy().len() + value.to_text().len();
        let new = size(key, &value);
        let old = self.look(plugin_id, scope, |values| {
            values.get(key).map_or(0, |value| size(key, value))
        });
        let total: usize = {
            let plugins = lock(&self.0);
            let scopes = plugins.get(plugin_id).into_iter().flat_map(HashMap::values);
            scopes.flatten().map(|(key, value)| size(key, value)).sum()
        };
        if new > old && (total - old + new) as u64 > max_total_bytes {
            return Ok(false);
        }
        self.look(plugin_id, scope, |values| values.insert(key.clone(), value));
        Ok(true)
    }

    async fn delete(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        key: &WireText,
    ) -> Result<(), DomainError> {
        self.look(plugin_id, scope, |values| values.remove(key));
        Ok(())
    }

    async fn delete_plugin(&self, plugin_id: &str) -> Result<(), DomainError> {
        lock(&self.0).remove(plugin_id);
        Ok(())
    }

    async fn list(
        &self,
        plugin_id: &str,
        scope: &PluginKvScope,
        prefix: Option<&WireText>,
    ) -> Result<Vec<WireText>, DomainError> {
        let starts = |key: &WireText| {
            let prefix = prefix.into_iter().flat_map(WireText::units);
            let mut units = key.units();
            prefix.into_iter().all(|unit| units.next() == Some(unit))
        };
        let keys = self.look(plugin_id, scope, |values| {
            let keys = values.keys().filter(|key| starts(key));
            keys.cloned().collect()
        });
        Ok(keys)
    }
}

/// Plugin settings in memory, with revisions like the JSON files (ADR-0019).
#[derive(Debug, Default)]
pub struct InMemoryPluginSettingsRepository(
    Mutex<HashMap<String, Revisioned<PluginSettingsValues>>>,
);

#[async_trait]
impl PluginSettingsRepository for InMemoryPluginSettingsRepository {
    async fn get(&self, plugin_id: &str) -> Result<Revisioned<PluginSettingsValues>, DomainError> {
        Ok(lock(&self.0).get(plugin_id).cloned().unwrap_or_default())
    }

    async fn update(
        &self,
        plugin_id: &str,
        change: PluginSettingsChange,
        base_revision: u64,
    ) -> Result<Revisioned<PluginSettingsValues>, DomainError> {
        let mut settings = lock(&self.0);
        let stored = settings.entry(plugin_id.to_owned()).or_default();
        if stored.revision != base_revision {
            return Err(changed_elsewhere(stored.revision));
        }
        let values = std::mem::take(&mut stored.value).into_iter();
        stored.value = values
            .chain(change.set)
            .filter(|(key, _)| !change.remove.contains(key))
            .collect();
        stored.revision += 1;
        Ok(stored.clone())
    }
}
