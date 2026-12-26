//! Lists plugins, enables and disables them. `PluginAdmin` is in `plugins/admin.rs`.

use std::sync::Arc;

use fdash_domain::{DomainError, DomainErrorCode, UserIdentity};

use super::UseCaseDeps;
use crate::plugins::{PluginShutdownDeps, PluginView, stop_plugin_work};
use crate::ports::{AccessAction, AccessResource};

#[derive(Debug, Clone, PartialEq)]
pub struct PluginList {
    pub plugins: Vec<Arc<PluginView>>,
    /// Staged changes wait for the next start of the application.
    pub restart_required: bool,
}

impl UseCaseDeps {
    /// Asks the access policy for `action` on a plugin.
    pub(super) async fn check_plugin(
        &self,
        identity: &UserIdentity,
        action: AccessAction,
        plugin_id: &str,
    ) -> Result<(), DomainError> {
        let resource = AccessResource::Plugin(plugin_id.to_owned());
        self.access.check(identity, action, resource).await
    }

    /// The plugin, when it may run now.
    pub(super) async fn active_plugin(
        &self,
        plugin_id: &str,
    ) -> Result<Arc<PluginView>, DomainError> {
        let plugin = self.plugins.get(plugin_id).await?;
        if plugin.plugin.is_active() {
            return Ok(plugin);
        }
        let message = format!("Plugin '{plugin_id}' is not enabled");
        let status = plugin.plugin.status.as_str().into();
        let details = [("pluginId", plugin_id.into()), ("status", status)];
        Err(DomainError::new(DomainErrorCode::PluginError, message).with_details(details))
    }

    /// The plugin whose page asks, when it may run now and declares one of the `capabilities` (ADR-0020): what a
    /// frame does and what a described screen does have each their own.
    pub(super) async fn plugin_of_page(
        &self,
        plugin_id: &str,
        capabilities: &[&str],
    ) -> Result<Arc<PluginView>, DomainError> {
        let plugin = self.active_plugin(plugin_id).await?;
        if plugin
            .capabilities
            .iter()
            .any(|name| capabilities.contains(&name.as_str()))
        {
            return Ok(plugin);
        }
        let capability = capabilities.first().unwrap_or(&"");
        let message = format!("Plugin '{plugin_id}' does not list '{capability}' in its manifest");
        let error = DomainError::new(DomainErrorCode::PermissionDenied, message);
        Err(error.with_details([("pluginId", plugin_id.into())]))
    }

    /// Stops everything a plugin that may no longer run is doing.
    pub(super) async fn stop_plugin(&self, plugin_id: &str) -> Result<(), DomainError> {
        let deps = PluginShutdownDeps {
            jobs: Arc::clone(&self.jobs),
            scheduler: Arc::clone(&self.scheduler),
            plugin_hosts: Arc::clone(&self.plugin_hosts),
            resolver: self.resolver.clone(),
            events: Arc::clone(&self.events),
            downloads: Arc::clone(&self.downloads),
        };
        stop_plugin_work(&deps, plugin_id).await
    }
}

use_case! {
    /// The plugins the user may see, with their status and pending changes (brief 9 `GET /plugins`).
    ListPlugins
}

impl ListPlugins {
    pub async fn execute(&self, identity: &UserIdentity) -> Result<PluginList, DomainError> {
        let deps = &self.deps;
        let mut plugins = Vec::new();
        for plugin in deps.plugins.list().await? {
            let id = plugin.plugin.id.as_str();
            let allowed = deps.check_plugin(identity, AccessAction::Read, id).await;
            if allowed.is_ok() {
                plugins.push(plugin);
            }
        }
        let restart_required = plugins.iter().any(|plugin| plugin.pending.is_some());
        Ok(PluginList {
            plugins,
            restart_required,
        })
    }
}

use_case! {
    /// Enables a plugin without a restart (brief 8.4): its contributions show again and its host
    /// starts on first use. Enabling an enabled plugin changes nothing. A failed plugin is `CONFLICT`.
    EnablePlugin
}

impl EnablePlugin {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
    ) -> Result<Arc<PluginView>, DomainError> {
        let deps = &self.deps;
        deps.check_plugin(identity, AccessAction::Manage, plugin_id)
            .await?;
        deps.plugins.enable(plugin_id).await
    }
}

use_case! {
    /// Disables a plugin without a restart (brief 8.4): stored, announced, and its work stopped (its
    /// active tasks, plan and download jobs cancelled, its mounts closed, its host stopped), as after
    /// an automatic disabling.
    DisablePlugin
}

impl DisablePlugin {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
    ) -> Result<Arc<PluginView>, DomainError> {
        let deps = &self.deps;
        deps.check_plugin(identity, AccessAction::Manage, plugin_id)
            .await?;
        let disabled = deps.plugins.disable(plugin_id).await?;
        deps.stop_plugin(plugin_id).await?;
        Ok(disabled)
    }
}
