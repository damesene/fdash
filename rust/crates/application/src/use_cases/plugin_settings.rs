//! Shows and changes the settings of a plugin; a secret is only told to be set.

use fdash_domain::{
    DomainError, DomainErrorCode, FormCheck, FormSchema, FormValue, FormValues, UserIdentity,
};
use fdash_json::{Json, JsonObject, Record, WireText};

use super::UseCaseDeps;
use crate::ports::{AccessAction, PluginSettingsChange, PluginSettingsValues};
use crate::{CoreEvent, Revisioned};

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
        let deps = &self.deps;
        let schema = deps.settings_schema(identity, plugin_id).await?;
        let stored = deps.plugin_settings.get(plugin_id).await?;
        Ok(masked(plugin_id, schema, stored))
    }
}

use_case! {
    /// `GET /plugins/settings`: the settings of every plugin that has some and that the user manages, in the
    /// order of the plugins. One whose stored settings are unreadable is left out: `GetPluginSettings` says why.
    ListPluginSettings
}

impl ListPluginSettings {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
    ) -> Result<Vec<PluginSettingsView>, DomainError> {
        let deps = &self.deps;
        let mut settings = Vec::new();
        for plugin in deps.plugins.list().await? {
            let id = plugin.plugin.id.as_str();
            let Some(schema) = plugin.settings.clone() else {
                continue;
            };
            let allowed = deps.check_plugin(identity, AccessAction::Manage, id).await;
            if allowed.is_err() {
                continue;
            }
            if let Ok(stored) = deps.plugin_settings.get(id).await {
                settings.push(masked(id, schema, stored));
            }
        }
        Ok(settings)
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
        let deps = &self.deps;
        let schema = deps.settings_schema(identity, plugin_id).await?;
        let PluginSettingsPatch { set, clear } = patch;
        let unknown = clear.iter().filter(|key| !declares(&schema, key));
        let unknown: Vec<_> = unknown.map(unknown_field).collect();
        if !unknown.is_empty() {
            return Err(DomainError::new(
                DomainErrorCode::ValidationError,
                "Some values are not valid",
            )
            .with_details([("problems", Json::List(unknown))]));
        }
        let set = json_values(schema.check(&Json::Object(set), FormCheck::Partial)?);
        let repository = &deps.plugin_settings;
        let current = repository.get(plugin_id).await?.value;
        // A cleared field is left with its default, or without a value.
        let given = current.into_iter().chain(set.clone());
        let given = given.filter(|(key, _)| declares(&schema, key) && !clear.contains(key));
        let after = json_values(schema.defaults()).into_iter().chain(given);
        schema.check(&Json::Object(after.collect()), FormCheck::Complete)?;
        let change = PluginSettingsChange { set, remove: clear };
        let updated = repository.update(plugin_id, change, base_revision).await?;
        deps.events.publish(CoreEvent::PluginSettingsChanged {
            plugin_id: plugin_id.to_owned(),
            revision: updated.revision,
        });
        Ok(masked(plugin_id, schema, updated))
    }
}

impl UseCaseDeps {
    /// The schema of a plugin's settings, for the owner.
    async fn settings_schema(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
    ) -> Result<FormSchema, DomainError> {
        self.check_plugin(identity, AccessAction::Manage, plugin_id)
            .await?;
        let plugin = self.plugins.get(plugin_id).await?;
        plugin.settings.clone().ok_or_else(|| {
            let message = format!("Plugin '{plugin_id}' has no settings");
            DomainError::new(DomainErrorCode::NotFound, message)
                .with_details([("pluginId", plugin_id.into())])
        })
    }
}

fn masked(
    plugin_id: &str,
    schema: FormSchema,
    stored: Revisioned<PluginSettingsValues>,
) -> PluginSettingsView {
    let Revisioned { value, revision } = stored;
    let is_set = |key: &WireText| {
        let mut values = value.iter();
        values.any(|(name, value)| {
            name == key && value.as_text().is_some_and(|text| !text.is_empty())
        })
    };
    let secrets = schema.secret_fields();
    let secrets: Record<bool> = secrets.map(|key| (key.clone(), is_set(key))).collect();
    let is_secret = |key: &WireText| secrets.iter().any(|(name, _)| name == key);
    let shown = value.into_iter().filter(|(key, _)| !is_secret(key));
    // A value stored before the schema changed may no longer fit it, or its field is gone: it is left
    // out.
    let fitting = shown.filter_map(|entry| {
        let one = Json::Object([entry].into_iter().collect());
        schema.check(&one, FormCheck::Partial).ok()
    });
    PluginSettingsView {
        plugin_id: plugin_id.to_owned(),
        revision,
        values: fitting.flatten().collect(),
        schema,
        secrets,
    }
}

fn declares(schema: &FormSchema, key: &WireText) -> bool {
    schema.properties.iter().any(|(name, _)| name == key)
}

fn unknown_field(key: &WireText) -> Json {
    let problem = [
        ("key", key.clone().into()),
        ("message", "Unknown field".into()),
    ];
    Json::Object(problem.into_iter().collect())
}

fn json_values(values: FormValues) -> JsonObject {
    let values = values.into_iter().map(|(key, value)| {
        let value = match value {
            FormValue::Text(text) => text.into(),
            FormValue::Number(number) => Json::Number(number),
            FormValue::Boolean(value) => Json::Bool(value),
            FormValue::List(texts) => Json::List(texts.into_iter().map(Json::from).collect()),
        };
        (key, value)
    });
    values.collect()
}
