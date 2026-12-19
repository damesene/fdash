/**
 * Server entry of the plugin SDK (runs in a plugin host process). M0 skeleton: the API version and
 * the manifest type. The runtime interfaces (`PluginContext`, VFS read access, `PlanBuilder`) are
 * types in `@fdash/contracts` and arrive here in M5.
 */
export type { PluginManifest } from "@fdash/contracts";
export { PLUGIN_API_VERSION } from "./version.ts";
