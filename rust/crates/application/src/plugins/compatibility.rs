//! Counterpart of `packages/application/src/plugins/plugin-compatibility.ts`.

use fdash_domain::SemanticVersion;

use super::PluginHostOffer;
use super::check_manifest::missing_capabilities;
use crate::ports::PluginHelloAnswer;

/// Why a plugin's handshake answer rules it out (ADR-0020, brief 8.5): a required capability is
/// missing, or the plugin was built against an SDK line this fdash does not implement (same major; for
/// `0.x`, same minor). The one rule for every plugin process: a plugin host (`PluginHostCoordinator`),
/// a task's sandbox and an operation sandbox (job runtime), so a plugin refused by its host never runs
/// code as a task or an operation either (M5-5).
pub fn incompatibility(answer: &PluginHelloAnswer, offer: &PluginHostOffer) -> Option<String> {
    if let Some(missing) = missing_capabilities(&answer.requires, offer) {
        let refusal = format!("Requires capabilities this fdash does not offer: {missing}");
        return Some(refusal);
    }
    let line = |version: &str| {
        let version = SemanticVersion::parse(version)?;
        let minor = (version.major == 0).then_some(version.minor);
        Some((version.major, minor))
    };
    let built = line(&answer.sdk_version);
    let mut implemented = offer.sdk_versions.iter();
    let compatible = built.is_some() && implemented.any(|version| line(version) == built);
    (!compatible).then(|| {
        let versions = offer.sdk_versions.join(", ");
        let built = &answer.sdk_version;
        format!("Built against SDK {built}; this fdash implements {versions}")
    })
}
