//! Installs, upgrades and removes plugins, with the next start.

use std::sync::Arc;

use fdash_domain::{DomainError, DomainErrorCode, UserIdentity};

use super::UseCaseDeps;
use crate::plugins::PluginView;
use crate::ports::{
    AccessAction, AccessResource, PluginChangeEffect, PluginPackageManager, PluginPackageUpload,
    StagedPluginPackage,
};

/// A staged change as the owner sees it: the plugin with its pending change, and when it applies.
#[derive(Debug, Clone, PartialEq)]
pub struct PluginChange {
    pub plugin: Arc<PluginView>,
    pub effective: PluginChangeEffect,
}

impl UseCaseDeps {
    pub(super) fn packages(&self) -> Result<&dyn PluginPackageManager, DomainError> {
        self.packages.as_deref().ok_or_else(|| {
            let message = "Plugins cannot be installed or removed here";
            DomainError::new(DomainErrorCode::Unsupported, message)
        })
    }

    /// Asks the access policy for changing the instance.
    pub(super) async fn check_manage(&self, identity: &UserIdentity) -> Result<(), DomainError> {
        let (action, resource) = (AccessAction::Manage, AccessResource::System);
        self.access.check(identity, action, resource).await
    }

    /// Lists a staged change on its plugin (and announces it), then answers the plugin as it is now.
    async fn staged(
        &self,
        effective: PluginChangeEffect,
        plugin_id: &str,
    ) -> Result<PluginChange, DomainError> {
        self.plugins.refresh_pending().await;
        let plugin = self.plugins.get(plugin_id).await?;
        Ok(PluginChange { plugin, effective })
    }
}

use_case! {
    /// Installs or upgrades a plugin, first step (OQ-4, brief 8.4): unpacks and checks the uploaded
    /// package and answers what it asks for. Nothing is installed until [`ConfirmPluginInstall`].
    /// Managing plugins is an action on the instance (`Manage` on `System`): the plugin id is not
    /// known before the package is read.
    StagePluginInstall
}

impl StagePluginInstall {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        upload: PluginPackageUpload,
    ) -> Result<StagedPluginPackage, DomainError> {
        let deps = &self.deps;
        deps.check_manage(identity).await?;
        let staged = deps.packages()?.stage_install(upload).await?;
        let known = deps.plugins.source_of(&staged.plugin_id);
        Ok(StagedPluginPackage {
            is_other_source: known.is_other_than(None),
            ..staged
        })
    }
}

use_case! {
    /// Installs or upgrades a staged package after the owner accepted its permissions (OQ-4). With the
    /// v1 adapter it becomes active at the next start; the plugin lists the pending change at once and
    /// every client hears `plugins.changed`. `keep_data` keeps the settings and data of a plugin of the same id
    /// from another source (ADR-0047, 4).
    ConfirmPluginInstall
}

impl ConfirmPluginInstall {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        token: &str,
        keep_data: bool,
    ) -> Result<PluginChange, DomainError> {
        let deps = &self.deps;
        deps.check_manage(identity).await?;
        let packages = deps.packages()?;
        let committed = packages.commit(token, keep_data).await?;
        deps.staged(packages.change_effect(), &committed.plugin_id)
            .await
    }
}

use_case! {
    /// Removes an installed plugin (brief 8.4): it keeps working until the next start; its settings and
    /// stored data are deleted then only when the owner asked for it. Built-in plugins are `CONFLICT`.
    RemovePlugin
}

impl RemovePlugin {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
        delete_data: bool,
    ) -> Result<PluginChange, DomainError> {
        let deps = &self.deps;
        deps.check_plugin(identity, AccessAction::Manage, plugin_id)
            .await?;
        let packages = deps.packages()?;
        let effect = packages.change_effect();
        if effect == PluginChangeEffect::Now {
            deps.stop_plugin(plugin_id).await?;
        }
        packages.stage_remove(plugin_id, delete_data).await?;
        deps.staged(effect, plugin_id).await
    }
}

use_case! {
    /// Discards a plugin's pending install, upgrade or removal (`NOT_FOUND` when it has none).
    CancelPluginChange
}

impl CancelPluginChange {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
    ) -> Result<(), DomainError> {
        let deps = &self.deps;
        deps.check_plugin(identity, AccessAction::Manage, plugin_id)
            .await?;
        deps.packages()?.cancel_pending(plugin_id).await?;
        deps.plugins.refresh_pending().await;
        Ok(())
    }
}
