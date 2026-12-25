//! Whether a plugin's answer to the handshake fits this fdash (ADR-0020).

use super::PluginHostOffer;
use super::api_version::runs_on;
use super::check_manifest::missing_capabilities;
use crate::ports::PluginHelloAnswer;

/// Why a plugin's handshake answer rules it out (ADR-0020, brief 8.5): a required capability is
/// missing, or the plugin was built for a version of the plugin API that does not run here ([`runs_on`]). The one rule for every plugin process: a plugin host (`PluginHostCoordinator`),
/// a task's sandbox and an operation sandbox (job runtime), so a plugin refused by its host never runs
/// code as a task or an operation either (M5-5).
pub fn incompatibility(answer: &PluginHelloAnswer, offer: &PluginHostOffer) -> Option<String> {
    if let Some(missing) = missing_capabilities(&answer.requires, offer) {
        let refusal = format!("Requires capabilities this fdash does not offer: {missing}");
        return Some(refusal);
    }
    let built = &answer.api_version;
    let mut implemented = offer.api_versions.iter();
    let compatible = implemented.any(|version| runs_on(built, version));
    (!compatible).then(|| {
        let versions = offer.api_versions.join(", ");
        format!("Built for plugin API {built}; this fdash implements {versions}")
    })
}
