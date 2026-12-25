/**
 * The version of the plugin API this SDK is made for, not the version of the SDK, which counts the SDK's own changes.
 * Plugins declare the range they need in the manifest field `api`. The API stays below 1.0.0 and
 * `experimental` until fdash v1 (D3): until then a minor version may change calls. Capabilities
 * (`PLUGIN_CAPABILITIES`), checked at the handshake, are for what a host lacks or switches off although its API has it.
 */
export const PLUGIN_API_VERSION = "0.6.0";
export const PLUGIN_API_STABILITY = "experimental";
