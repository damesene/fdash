/**
 * Feature modules of the app (AGENTS.md "Features are modules"): the shell uses them only through
 * this file; each module's folder is reached through its own `index.ts` from `registry.ts` alone.
 */
export { withModuleStrings } from "./module-strings.ts";
export { enabledWebModules } from "./registry.ts";
export { type Modules, useModuleShell, useModules } from "./use-modules.ts";
export type {
  FolderGroup,
  InstalledPluginParts,
  ListGestureListener,
  ListOverlayProps,
  PlacesSectionProps,
  PluginOffers,
} from "./web-module.ts";
