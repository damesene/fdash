//! Counterpart of `packages/application/src/use-cases/plugin-packages.ts`.

use std::sync::Arc;

use fdash_domain::{DomainError, UserIdentity};

use super::not_ported::not_ported;
use crate::plugins::PluginView;
use crate::ports::{PluginChangeEffect, PluginPackageUpload, StagedPluginPackage};

/// A staged change as the owner sees it: the plugin with its pending change, and when it applies.
#[derive(Debug, Clone, PartialEq)]
pub struct PluginChange {
    pub plugin: Arc<PluginView>,
    pub effective: PluginChangeEffect,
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
        not_ported("StagePluginInstall", (&self.deps, identity, upload)).await
    }
}

use_case! {
    /// Installs or upgrades a staged package after the owner accepted its permissions (OQ-4). With the
    /// v1 adapter it becomes active at the next start; the plugin lists the pending change at once and
    /// every client hears `plugins.changed`.
    ConfirmPluginInstall
}

impl ConfirmPluginInstall {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        token: &str,
    ) -> Result<PluginChange, DomainError> {
        not_ported("ConfirmPluginInstall", (&self.deps, identity, token)).await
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
        let inputs = (&self.deps, identity, plugin_id, delete_data);
        not_ported("RemovePlugin", inputs).await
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
        not_ported("CancelPluginChange", (&self.deps, identity, plugin_id)).await
    }
}
