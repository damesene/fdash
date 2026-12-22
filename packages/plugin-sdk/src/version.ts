/**
 * Semver of the public plugin API. Plugins declare the range they need in the manifest field `sdk`.
 * Stays below 1.0.0 and `experimental` until fdash v1 (D3): until then a minor version may change
 * calls. New features arrive as host capabilities (`PLUGIN_CAPABILITIES`), checked at the
 * handshake, so a plugin can tell what the host it runs on offers.
 */
export const PLUGIN_API_VERSION = "0.3.0";
export const PLUGIN_API_STABILITY = "experimental";
