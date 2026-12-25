//! The plugins of this fdash: found once at startup, enabled and disabled while it runs.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode, Plugin, PluginSource, PluginStatus};

use super::applied_changes::note_applied;
use super::catalog::{CatalogEntry, build_catalog};
use super::contributions;
use super::pending_changes::with_pending_changes;
use super::state_records::StateRecords;
use super::{
    PluginAdmin, PluginDirectory, PluginFileAccess, PluginHostOffer, PluginManifestInfo,
    PluginOperationDeclaration, PluginPages, PluginSourceKnown, PluginView, VfsProviderDeclaration,
};
use crate::CoreEvent;
use crate::ports::{
    DisabledBy, EventPublisher, Logger, PluginDiscovery, PluginHostSpec, PluginKvStore,
    PluginPackageManager, PluginRegistry, PluginStateRecord, PluginStateRepository, error_field,
};

#[derive(Debug, Clone)]
pub struct PluginManagerDeps {
    pub discovery: Arc<dyn PluginDiscovery>,
    pub state: Arc<dyn PluginStateRepository>,
    pub events: Arc<dyn EventPublisher>,
    pub logger: Arc<dyn Logger>,
    pub offer: PluginHostOffer,
    /// Package changes staged for the next start (brief 8.4): applied by `load`, listed with the
    /// plugins. Without it nothing is ever pending.
    pub packages: Option<Arc<dyn PluginPackageManager>>,
    /// Plugin key-value data, deleted with a removal that asks for it.
    pub kv: Option<Arc<dyn PluginKvStore>>,
}

/// The plugins of this fdash (brief 8.3, 8.4): found once at startup (`load`), each with a status the
/// owner changes without a restart (`enable`, `disable`) and the core changes after crashes
/// (`auto_disable`) or a failed handshake (`fail`). Owner choices and automatic disabling are stored
/// through `PluginStateRepository`; every change is announced as `PluginsChanged`. Changes run one after
/// another, each to its end: whoever starts one must not drop it half done. Starting and stopping hosts
/// is the `PluginHostCoordinator`'s job.
#[derive(Debug)]
pub struct PluginManager {
    deps: PluginManagerDeps,
    records: StateRecords,
    known: Mutex<Known>,
    /// Held by the change that runs.
    changing: tokio::sync::Mutex<()>,
}

#[derive(Debug, Default)]
struct Known {
    entries: Vec<CatalogEntry>,
    /// Errors of pending changes that failed at this start, by plugin id.
    pending_errors: HashMap<String, DomainError>,
    /// A change is in place and only the next start can finish it.
    has_unfinished: bool,
}

impl PluginManager {
    pub fn new(deps: PluginManagerDeps) -> Self {
        Self {
            records: StateRecords::new(Arc::clone(&deps.state)),
            deps,
            known: Mutex::default(),
            changing: tokio::sync::Mutex::default(),
        }
    }

    /// Applies the package changes staged before the restart (remove, upgrade, install; brief 8.4),
    /// discovers the packages and reads the stored state. Called once at startup, before routes serve.
    /// Fails only when the state file is unreadable (brief 10.2: startup stops); a change that cannot be
    /// applied is listed on its plugin (`pending_error`) instead.
    pub async fn load(&self) -> Result<(), DomainError> {
        let _turn = self.changing.lock().await;
        self.records.load().await?;
        let applied = match &self.deps.packages {
            Some(packages) => packages.apply_pending().await,
            None => Vec::new(),
        };
        let unapplied = note_applied(&self.deps, &self.records, applied).await;
        let discovered = self.deps.discovery.discover().await;
        {
            let mut known = self.known();
            known.pending_errors = unapplied.failed;
            known.has_unfinished = !unapplied.held.is_empty();
            known.entries = build_catalog(discovered, &self.records.all(), &self.deps.offer);
            for entry in &mut known.entries {
                if let Some(reason) = unapplied.held.get(entry.id()) {
                    let view = Arc::make_mut(&mut entry.view);
                    view.plugin = view.plugin.clone().fail(reason.clone());
                }
            }
            for entry in &known.entries {
                let plugin = &entry.view.plugin;
                if plugin.status == PluginStatus::Failed {
                    let reason = plugin.reason.as_deref().unwrap_or_default().into();
                    let fields = [("pluginId", entry.id().into()), ("reason", reason)];
                    self.deps.logger.warn("Plugin cannot run", fields);
                }
            }
        }
        self.read_pending().await;
        Ok(())
    }

    /// Whether a change waits for the next start (brief 11.11), or for it to be finished.
    pub fn has_pending_changes(&self) -> bool {
        let known = self.known();
        let mut entries = known.entries.iter();
        known.has_unfinished || entries.any(|entry| entry.view.pending.is_some())
    }

    async fn read_pending(&self) {
        let pending = match &self.deps.packages {
            Some(packages) => packages.list_pending().await,
            None => Ok(Vec::new()),
        };
        match pending {
            Ok(pending) => {
                let mut known = self.known();
                let entries = std::mem::take(&mut known.entries);
                known.entries = with_pending_changes(entries, &pending, &known.pending_errors);
            }
            Err(error) => {
                let fields = [("error", error_field(&error))];
                let logger = &self.deps.logger;
                logger.error("Cannot read pending plugin changes", fields);
            }
        }
    }

    /// Changes a plugin's status, stores `record` for it and announces it; nothing happens when the
    /// status stays.
    async fn change(
        &self,
        id: &str,
        transition: impl FnOnce(Plugin) -> Result<Plugin, DomainError> + Send,
        record: Option<PluginStateRecord>,
    ) -> Result<Arc<PluginView>, DomainError> {
        let _turn = self.changing.lock().await;
        let view = self.entry(id)?.view;
        let plugin = transition(view.plugin.clone())?;
        if plugin == view.plugin {
            return Ok(view);
        }
        if let Some(record) = record {
            let is_installed = plugin.source == PluginSource::Installed;
            let installed_version = is_installed.then(|| plugin.version.clone());
            self.records
                .put(PluginStateRecord {
                    installed_version,
                    // A choice about a plugin does not change where it came from.
                    repository: self.records.of(id).and_then(|known| known.repository),
                    ..record
                })
                .await?;
        }
        let status = plugin.status.as_str();
        let view = Arc::new(PluginView {
            plugin,
            ..PluginView::clone(&view)
        });
        {
            let mut known = self.known();
            let entry = known.entries.iter_mut().find(|entry| entry.id() == id);
            if let Some(entry) = entry {
                entry.view = Arc::clone(&view);
            }
        }
        self.deps.events.publish(CoreEvent::PluginsChanged);
        let fields = [("pluginId", id.into()), ("status", status.into())];
        self.deps.logger.info("Plugin status changed", fields);
        Ok(view)
    }

    fn entry(&self, id: &str) -> Result<CatalogEntry, DomainError> {
        let known = self.known();
        let found = known.entries.iter().find(|entry| entry.id() == id);
        found.cloned().ok_or_else(|| {
            let message = format!("No plugin '{id}'");
            about(DomainErrorCode::NotFound, message, id)
        })
    }

    /// What `of` takes from the manifest of each enabled plugin.
    fn of_enabled<T>(&self, of: impl Fn(&PluginManifestInfo) -> Vec<T>) -> Vec<T> {
        let known = self.known();
        let entries = known.entries.iter();
        entries
            .filter(|entry| entry.view.plugin.is_active())
            .filter_map(|entry| entry.manifest.as_deref())
            .flat_map(of)
            .collect()
    }

    fn known(&self) -> MutexGuard<'_, Known> {
        self.known.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[async_trait]
impl PluginRegistry for PluginManager {
    async fn list(&self) -> Result<Vec<Arc<PluginView>>, DomainError> {
        let known = self.known();
        let views = known.entries.iter().map(|entry| Arc::clone(&entry.view));
        Ok(views.collect())
    }

    async fn get(&self, id: &str) -> Result<Arc<PluginView>, DomainError> {
        self.entry(id).map(|entry| entry.view)
    }

    async fn vfs_providers(&self) -> Result<Vec<VfsProviderDeclaration>, DomainError> {
        Ok(self.of_enabled(contributions::vfs_providers))
    }

    async fn operations(&self) -> Result<Vec<PluginOperationDeclaration>, DomainError> {
        Ok(self.of_enabled(contributions::operations))
    }
}

#[async_trait]
impl PluginAdmin for PluginManager {
    /// Enables a plugin; stored and announced. A failed plugin, or one whose installation waits for the
    /// next start, is refused with `CONFLICT`.
    async fn enable(&self, id: &str) -> Result<Arc<PluginView>, DomainError> {
        if self.entry(id).is_ok_and(|entry| entry.staged) {
            let message = format!("Plugin '{id}' is installed at the next start");
            return Err(about(DomainErrorCode::Conflict, message, id));
        }
        let record = PluginStateRecord {
            enabled: true,
            disabled_by: None,
            ..disabled_by(DisabledBy::Owner, id)
        };
        self.change(id, Plugin::enable, Some(record)).await
    }

    async fn disable(&self, id: &str) -> Result<Arc<PluginView>, DomainError> {
        let record = disabled_by(DisabledBy::Owner, id);
        let disable = |plugin: Plugin| Ok(plugin.disable());
        self.change(id, disable, Some(record)).await
    }

    /// Where an enabled plugin's pages are served from (brief 8.7): the folder of each page and
    /// `assets`. `NOT_FOUND` for an unknown plugin, one that is not enabled, or one without pages.
    async fn pages(&self, id: &str) -> Result<PluginPages, DomainError> {
        let entry = self.entry(id)?;
        let plugin = &entry.view.plugin;
        let manifest = entry.manifest.filter(|_| plugin.is_active());
        let pages = manifest.and_then(|manifest| {
            Some(PluginPages {
                plugin_id: id.to_owned(),
                version: plugin.version.clone(),
                location: entry.location,
                folders: contributions::page_folders(&manifest)?,
                reads_files: manifest.permissions.fs == PluginFileAccess::Read,
            })
        });
        pages.ok_or_else(|| {
            let message = format!("Plugin '{id}' has no pages to show");
            about(DomainErrorCode::NotFound, message, id)
        })
    }

    fn source_of(&self, id: &str) -> PluginSourceKnown {
        let from = |repository: Option<String>| {
            repository.map_or(PluginSourceKnown::Upload, PluginSourceKnown::Repository)
        };
        if let Some(record) = self.records.of(id) {
            return from(record.repository);
        }
        // Installed before fdash wrote down where from, which was by an upload.
        match self.entry(id) {
            Ok(entry) if !entry.staged => from(None),
            _ => PluginSourceKnown::Nothing,
        }
    }

    async fn refresh_pending(&self) {
        let _turn = self.changing.lock().await;
        self.read_pending().await;
        self.deps.events.publish(CoreEvent::PluginsChanged);
    }
}

#[async_trait]
impl PluginDirectory for PluginManager {
    /// `NOT_FOUND` for an unknown plugin, `PLUGIN_ERROR` (`details.status`) for one that is not enabled,
    /// `UNSUPPORTED` without server code.
    fn host_spec(&self, id: &str) -> Result<PluginHostSpec, DomainError> {
        let entry = self.entry(id)?;
        let plugin = &entry.view.plugin;
        let Some(manifest) = entry.manifest.filter(|_| plugin.is_active()) else {
            let message = format!("Plugin '{id}' is not enabled");
            let error = DomainError::new(DomainErrorCode::PluginError, message);
            let status = plugin.status.as_str().into();
            return Err(error.with_details([("pluginId", id.into()), ("status", status)]));
        };
        let server_entry = manifest.entry.server.clone().ok_or_else(|| {
            let message = format!("Plugin '{id}' has no server code");
            about(DomainErrorCode::Unsupported, message, id)
        })?;
        Ok(PluginHostSpec {
            plugin_id: id.to_owned(),
            version: plugin.version.clone(),
            location: entry.location,
            server_entry,
            runtime: manifest.entry.runtime,
        })
    }

    async fn auto_disable(
        &self,
        id: &str,
        reason: &str,
        crash_count: u32,
    ) -> Result<(), DomainError> {
        let record = PluginStateRecord {
            reason: Some(reason.to_owned()),
            crash_count,
            ..disabled_by(DisabledBy::Crashes, id)
        };
        let disable = |plugin: Plugin| Ok(plugin.auto_disable(reason.to_owned()));
        self.change(id, disable, Some(record)).await.map(drop)
    }

    /// Not stored: the next start checks the package again.
    async fn fail(&self, id: &str, reason: &str) -> Result<(), DomainError> {
        let fail = |plugin: Plugin| Ok(plugin.fail(reason.to_owned()));
        self.change(id, fail, None).await.map(drop)
    }
}

fn disabled_by(by: DisabledBy, id: &str) -> PluginStateRecord {
    PluginStateRecord {
        id: id.to_owned(),
        enabled: false,
        disabled_by: Some(by),
        reason: None,
        crash_count: 0,
        installed_version: None,
        repository: None,
    }
}

fn about(code: DomainErrorCode, message: String, plugin_id: &str) -> DomainError {
    DomainError::new(code, message).with_details([("pluginId", plugin_id.into())])
}
