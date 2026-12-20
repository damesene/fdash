/**
 * Web entry of the plugin SDK, bundled into a plugin's own HTML page that fdash shows in a sandboxed
 * iframe (viewer, side panel; brief 8.7). It wraps the `postMessage` protocol: core calls, the file
 * to show, events, theme variables, forwarded app shortcuts and focus hand-over. No framework is
 * required or provided. M0 skeleton: the API version and the protocol types (M5 draft).
 */
export type { FrameToHost, HostToFrame, PluginManifest } from "@fdash/contracts";
export { PLUGIN_API_VERSION } from "./version.ts";
