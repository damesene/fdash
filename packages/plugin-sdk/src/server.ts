/**
 * Server entry of the plugin SDK (runs in a plugin host process and, for VFS providers and plugin
 * operations, in job workers). M0 skeleton: the API version, the manifest type and the M5 draft
 * runtime interfaces, which are types in `@fdash/contracts`.
 */

export type {
  MountedVfs,
  PluginAbortSignal,
  PluginInputFs,
  PluginManifest,
  PluginOperationContext,
  PluginOperationImplementation,
  PluginOutputStream,
  PluginVfsEntry,
  RandomAccessSource,
  VfsProviderImplementation,
} from "@fdash/contracts";
export {
  missingCapabilities,
  PLUGIN_CAPABILITIES,
  type PluginCaller,
  type PluginCapability,
  type PluginHelloReply,
  type PluginHostHello,
  type PluginKvScope,
} from "@fdash/contracts";
export { PLUGIN_API_STABILITY, PLUGIN_API_VERSION } from "./version.ts";
