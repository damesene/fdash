//! Counterpart of the functions in `packages/contracts/src/plugins/manifest.ts`.

use crate::codec::Contract;
use crate::generated::{MANIFEST_EXTENSION_PREFIX, PLUGIN_MANIFEST_VERSION, PluginManifest};
use crate::json::Json;
use crate::schema::Issue;

/// Checks a manifest as read from `manifest.json`; unknown fields need the prefix `x-`. Readers look
/// at [`newer_manifest_version`] first, so a manifest of a newer format gets a clear message.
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
