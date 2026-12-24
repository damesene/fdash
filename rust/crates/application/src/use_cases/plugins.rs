//! Counterpart of `packages/application/src/use-cases/plugins.ts`; `PluginAdmin` is in
//! `plugins/admin.rs`.

use std::sync::Arc;

use fdash_domain::{DomainError, UserIdentity};

use super::not_ported::not_ported;
use crate::plugins::PluginView;

#[derive(Debug, Clone, PartialEq)]
pub struct PluginList {
    pub plugins: Vec<Arc<PluginView>>,
    /// Staged changes wait for the next start of the application.
    pub restart_required: bool,
}

use_case! {
    /// The plugins the user may see, with their status and pending changes (brief 9 `GET /plugins`).
    ListPlugins
}

impl ListPlugins {
    pub async fn execute(&self, identity: &UserIdentity) -> Result<PluginList, DomainError> {
        not_ported("ListPlugins", (&self.deps, identity)).await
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
        not_ported("EnablePlugin", (&self.deps, identity, plugin_id)).await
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
        not_ported("DisablePlugin", (&self.deps, identity, plugin_id)).await
    }
}
