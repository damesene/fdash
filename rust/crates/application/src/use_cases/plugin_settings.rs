//! Counterpart of `packages/application/src/use-cases/plugin-settings.ts`.

use fdash_domain::{DomainError, FormSchema, FormValues, UserIdentity};
use fdash_json::{JsonObject, Record, WireText};

use super::not_ported::not_ported;

/// A plugin's settings as the browser may see them (brief 8.8): the schema, the stored values of the
/// fields that are not secret (defaults are the client's to show), and for each secret field only
/// whether it is set. Secret values never leave the server this way.
#[derive(Debug, Clone, PartialEq)]
pub struct PluginSettingsView {
    pub plugin_id: String,
    pub revision: u64,
    pub schema: FormSchema,
    pub values: FormValues,
    pub secrets: Record<bool>,
}

/// A change from the browser: fields to set, and fields to clear (`null` on the wire): a cleared field
/// takes its default again, a cleared secret is no longer set.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PluginSettingsPatch {
    pub set: JsonObject,
    pub clear: Vec<WireText>,
}

use_case! {
    /// `GET /plugins/:id/settings` (brief 9): the owner reads a plugin's settings, secrets masked.
    GetPluginSettings
}

impl GetPluginSettings {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
    ) -> Result<PluginSettingsView, DomainError> {
        not_ported("GetPluginSettings", (&self.deps, identity, plugin_id)).await
    }
}

use_case! {
    /// `PATCH /plugins/:id/settings` (brief 9): checks the change against the manifest's settings
    /// schema (unknown fields, types, ranges, choices; required fields after the change), then stores
    /// it based on the revision the client saw (ADR-0019). The plugin reads the new values on its next
    /// call (`settings.get`). Answers the settings as `GET` does, secrets masked.
    UpdatePluginSettings
}

impl UpdatePluginSettings {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
        patch: PluginSettingsPatch,
        base_revision: u64,
    ) -> Result<PluginSettingsView, DomainError> {
        let inputs = (&self.deps, identity, plugin_id, patch, base_revision);
        not_ported("UpdatePluginSettings", inputs).await
    }
}
