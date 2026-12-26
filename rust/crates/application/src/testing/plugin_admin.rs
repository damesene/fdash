//! Plugins as a test sets them up, for tests that need no real `PluginManager`.

use std::fmt;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode, Plugin, PluginSource, PluginStatus};

use super::Recording;
use super::recording::lock;
use super::tasks::others_first;
use crate::plugins::{
    PluginAdmin, PluginCaller, PluginDirectory, PluginHosts, PluginLease, PluginManifestInfo,
    PluginOperationDeclaration, PluginPages, PluginRuntime, PluginSourceKnown, PluginView,
    VfsProviderDeclaration,
};
use crate::ports::{PluginGuestAnswer, PluginGuestCall, PluginHostSpec, PluginRegistry};

fn error(code: DomainErrorCode, message: &str, plugin_id: &str) -> DomainError {
    DomainError::new(code, message).with_details([("pluginId", plugin_id.into())])
}

/// An enabled plugin with what `manifest` says of it and no contributions; a test sets those it needs.
pub fn test_plugin(manifest: PluginManifestInfo) -> PluginView {
    PluginView {
        plugin: Plugin {
            id: manifest.id,
            version: manifest.version,
            source: PluginSource::Builtin,
            status: PluginStatus::Enabled,
            reason: None,
        },
        name: manifest.name,
        description: manifest.description,
        permissions: manifest.permissions,
        repository: None,
        pending: None,
        pending_error: None,
        commands: Vec::new(),
        categories: Vec::new(),
        capabilities: Vec::new(),
        viewers: Vec::new(),
        pages: Vec::new(),
        screens: Vec::new(),
        file_types: Vec::new(),
        downloads: Vec::new(),
        settings: None,
        columns: Vec::new(),
        vfs_providers: Vec::new(),
        renditions: Vec::new(),
    }
}

/// Plugins as a test sets them up. Enabling and disabling changes their status.
#[derive(Debug, Default)]
pub struct FakePluginAdmin {
    pub plugins: Mutex<Vec<PluginView>>,
    pub providers: Mutex<Vec<VfsProviderDeclaration>>,
    pub operations: Mutex<Vec<PluginOperationDeclaration>>,
    pub pages: Mutex<Vec<PluginPages>>,
}

impl FakePluginAdmin {
    fn change(
        &self,
        id: &str,
        change: impl FnOnce(Plugin) -> Result<Plugin, DomainError>,
    ) -> Result<Arc<PluginView>, DomainError> {
        let mut plugins = lock(&self.plugins);
        let found = plugins
            .iter_mut()
            .find(|view| view.plugin.id.as_str() == id);
        let view = found.ok_or_else(|| error(DomainErrorCode::NotFound, "Unknown plugin", id))?;
        view.plugin = change(view.plugin.clone())?;
        Ok(Arc::new(view.clone()))
    }
}

#[async_trait]
impl PluginRegistry for FakePluginAdmin {
    async fn list(&self) -> Result<Vec<Arc<PluginView>>, DomainError> {
        let plugins = lock(&self.plugins);
        Ok(plugins.iter().cloned().map(Arc::new).collect())
    }

    async fn get(&self, id: &str) -> Result<Arc<PluginView>, DomainError> {
        self.change(id, Ok)
    }

    async fn vfs_providers(&self) -> Result<Vec<VfsProviderDeclaration>, DomainError> {
        Ok(lock(&self.providers).clone())
    }

    async fn operations(&self) -> Result<Vec<PluginOperationDeclaration>, DomainError> {
        Ok(lock(&self.operations).clone())
    }
}

#[async_trait]
impl PluginAdmin for FakePluginAdmin {
    async fn enable(&self, id: &str) -> Result<Arc<PluginView>, DomainError> {
        self.change(id, Plugin::enable)
    }

    async fn disable(&self, id: &str) -> Result<Arc<PluginView>, DomainError> {
        self.change(id, |plugin| Ok(plugin.disable()))
    }

    async fn pages(&self, id: &str) -> Result<PluginPages, DomainError> {
        let pages = lock(&self.pages);
        let found = pages.iter().find(|pages| pages.plugin_id == id);
        found
            .cloned()
            .ok_or_else(|| error(DomainErrorCode::NotFound, "No pages", id))
    }

    fn source_of(&self, id: &str) -> PluginSourceKnown {
        let plugins = lock(&self.plugins);
        let found = plugins.iter().find(|view| view.plugin.id.as_str() == id);
        found.map_or(PluginSourceKnown::Nothing, |view| match &view.repository {
            Some(repository) => PluginSourceKnown::Repository(repository.clone()),
            None => PluginSourceKnown::Upload,
        })
    }

    async fn refresh_pending(&self) {}
}

#[async_trait]
impl PluginDirectory for FakePluginAdmin {
    fn host_spec(&self, id: &str) -> Result<PluginHostSpec, DomainError> {
        let view = self.change(id, Ok)?;
        Ok(PluginHostSpec {
            plugin_id: id.to_owned(),
            version: view.plugin.version.clone(),
            location: format!("/plugins/{id}"),
            server_entry: "dist/server.js".to_owned(),
            runtime: PluginRuntime::Js,
        })
    }

    async fn auto_disable(&self, id: &str, _: &str, _: u32) -> Result<(), DomainError> {
        self.disable(id).await.map(drop)
    }

    async fn fail(&self, id: &str, _: &str) -> Result<(), DomainError> {
        self.disable(id).await.map(drop)
    }
}

type Behaviour = Arc<
    dyn Fn(&str, PluginGuestCall, &PluginCaller) -> Result<PluginGuestAnswer, DomainError>
        + Send
        + Sync,
>;

/// Plugin code played by the test. Without [`FakePluginHosts::answer_with`] every call is
/// `PLUGIN_ERROR`.
#[derive(Default)]
pub struct FakePluginHosts {
    pub stopped: Recording<String>,
    pub recycled: Recording<String>,
    /// The most calls that ran at the same time.
    pub most_at_once: AtomicUsize,
    running: AtomicUsize,
    behaviour: Mutex<Option<Behaviour>>,
}

impl FakePluginHosts {
    pub fn answer_with(
        &self,
        behaviour: impl Fn(
            &str,
            PluginGuestCall,
            &PluginCaller,
        ) -> Result<PluginGuestAnswer, DomainError>
        + Send
        + Sync
        + 'static,
    ) {
        *lock(&self.behaviour) = Some(Arc::new(behaviour));
    }
}

impl fmt::Debug for FakePluginHosts {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("FakePluginHosts")
            .finish_non_exhaustive()
    }
}

#[async_trait]
impl PluginHosts for FakePluginHosts {
    async fn call_export(
        &self,
        plugin_id: &str,
        call: PluginGuestCall,
        caller: &PluginCaller,
    ) -> Result<PluginGuestAnswer, DomainError> {
        let running = self.running.fetch_add(1, Ordering::SeqCst) + 1;
        self.most_at_once.fetch_max(running, Ordering::SeqCst);
        others_first().await;
        self.running.fetch_sub(1, Ordering::SeqCst);
        let behaviour = lock(&self.behaviour).clone();
        let screen = match &call {
            PluginGuestCall::RunScreen(screen) => Some(Arc::clone(&screen.link)),
            _ => None,
        };
        let answer = match behaviour {
            Some(behaviour) => behaviour(plugin_id, call, caller),
            None => Err(error(
                DomainErrorCode::PluginError,
                "No plugin hosts in this test",
                plugin_id,
            )),
        };
        // A screen goes on until it is closed, unless its plugin fails.
        if let Some(link) = screen.filter(|_| answer.is_ok()) {
            link.closed().await;
        }
        answer
    }

    fn lease(&self, _: &str) -> PluginLease {
        PluginLease::none()
    }

    async fn stop(&self, plugin_id: &str) {
        self.stopped.push(plugin_id.to_owned());
    }

    async fn recycle(&self, plugin_id: &str) {
        self.recycled.push(plugin_id.to_owned());
    }
}
