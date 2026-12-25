//! The check of a plugin's manifest and the version it was written for.

use fdash_json::Json;

use crate::codec::Contract;
use crate::generated::{MANIFEST_EXTENSION_PREFIX, PLUGIN_MANIFEST_VERSION, PluginManifest};
use crate::schema::Issue;

/// Checks a manifest as read from `manifest.json`; unknown fields need the prefix `x-`. Readers look
/// at [`newer_manifest_version`] and [`renamed_manifest_field`] first, so a manifest of another format gets a clear
/// message.
pub fn parse_plugin_manifest(raw: Json) -> Result<PluginManifest, Vec<Issue>> {
    let is_extension =
        |key: &crate::WireText| key.to_string_lossy().starts_with(MANIFEST_EXTENSION_PREFIX);
    PluginManifest::parse(match raw {
        Json::Object(fields) => Json::Object(
            fields
                .into_iter()
                .filter(|(key, _)| !is_extension(key))
                .collect(),
        ),
        other => other,
    })
}

/// The `manifestVersion` of a manifest newer than this build reads.
pub fn newer_manifest_version(raw: &Json) -> Option<f64> {
    let version = raw.as_object()?.get("manifestVersion")?.as_number()?;
    #[expect(clippy::cast_precision_loss, reason = "a small constant")]
    let known = PLUGIN_MANIFEST_VERSION as f64;
    (version > known).then_some(version)
}

/// What to say about a manifest with the former name of a field.
pub fn renamed_manifest_field(raw: &Json) -> Option<&'static str> {
    raw.as_object()?.get("sdk")?;
    Some("sdk: this field is now 'api', the range of plugin API versions the plugin works with")
}
