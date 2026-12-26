/** Feature modules' declarations (ADR-0031): the registry and each module's `index.ts`. */
export * from "./bookmarks/index.ts";
export * from "./folder-download/index.ts";
export * from "./plugin-repositories/index.ts";
export {
  MODULE_SETTINGS,
  USER_DATA_DEFINITIONS,
  USER_DATA_REGISTRY,
  USER_SETTINGS_DEFAULTS,
} from "./registry.ts";
export * from "./tab-sets/index.ts";
export * from "./thumbnails/index.ts";
