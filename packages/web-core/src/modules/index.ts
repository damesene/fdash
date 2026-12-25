/**
 * Feature modules (AGENTS.md "Features are modules"): the registry and the shapes of a module,
 * and the public API of each module (only its `index.ts`).
 */
export * from "./bookmarks/index.ts";
export * from "./clear-finished/index.ts";
export * from "./command-categories/index.ts";
export type {
  ActionBarContribution,
  CoreModule,
  DrawerSwipe,
  JobActionContribution,
  MenuContribution,
  ModuleDeviceSetting,
  ModuleEntry,
  PluginCommandGroups,
  WebManifestMembers,
} from "./core-module.ts";
export * from "./edge-swipe/index.ts";
export * from "./filter/index.ts";
export * from "./folder-download/index.ts";
export * from "./job-times/index.ts";
export { moduleSetting, moduleSettingName, withModuleSetting } from "./module-settings.ts";
export * from "./plugin-repositories/index.ts";
export * from "./pull-to-refresh/index.ts";
export {
  type ComposedModules,
  composeModules,
  ENABLED_MODULES,
  isModuleEnabled,
  MODULE_REGISTRY,
  moduleCommandsForListing,
} from "./registry.ts";
export * from "./retry/index.ts";
export * from "./share-target/index.ts";
export * from "./tab-sets/index.ts";
export * from "./thumbnails/index.ts";
