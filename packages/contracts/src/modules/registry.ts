/**
 * The contracts' half of feature modules (ADR-0031): the per-user data each module declares with
 * `defineUserData` (ADR-0032), its settings (`defineModuleSettings`, ADR-0053) and the routes of its part of the core
 * (ADR-0056), one line per module and kind. Server and client both read these registries; the server refuses every key that is not in them, and a
 * stored file whose key is gone (an orphan of a removed module) is only reported, never deleted. Removing a
 * module is deleting its folder here and its lines in this file and `modules/index.ts`.
 */
import type { RouteContract } from "../http/route.ts";
import { APP_SETTINGS_DEFAULTS, type UserSettingsDto } from "../settings.ts";
import type { ModuleSettingDefinition } from "../user-data/define-module-settings.ts";
import type { UserDataDefinition } from "../user-data/define-user-data.ts";
import { BOOKMARKS_DATA } from "./bookmarks/index.ts";
import { FOLDER_DOWNLOAD_DATA } from "./folder-download/index.ts";
import { pluginRepositoryRoutes } from "./plugin-repositories/index.ts";
import { TAB_SETS_DATA } from "./tab-sets/index.ts";
import { THUMBNAILS_SETTINGS } from "./thumbnails/index.ts";

export const USER_DATA_REGISTRY: Readonly<Record<string, UserDataDefinition>> = {
  bookmarks: BOOKMARKS_DATA,
  "tab-sets": TAB_SETS_DATA,
  "folder-download": FOLDER_DOWNLOAD_DATA,
};

/** Every declared key, in registry order. */
export const USER_DATA_DEFINITIONS: readonly UserDataDefinition[] = Object.values(USER_DATA_REGISTRY);

/** The routes that modules of the core serve; part of `routes`. */
export const MODULE_ROUTES = {
  ...pluginRepositoryRoutes,
} as const satisfies Record<string, RouteContract>;

const MODULE_SETTINGS_REGISTRY: Readonly<Record<string, Readonly<Record<string, ModuleSettingDefinition>>>> =
  {
    thumbnails: THUMBNAILS_SETTINGS,
  };

/** Every declared setting of a module by its key on the wire, `<module>.<name>`. */
export const MODULE_SETTINGS: Readonly<Record<string, ModuleSettingDefinition>> = Object.fromEntries(
  Object.entries(MODULE_SETTINGS_REGISTRY).flatMap(([module, settings]) =>
    Object.entries(settings).map(([name, definition]) => [`${module}.${name}`, definition]),
  ),
);

/** The settings of a user who never changed any, those of modules included. */
export const USER_SETTINGS_DEFAULTS: UserSettingsDto = {
  ...APP_SETTINGS_DEFAULTS,
  modules: Object.fromEntries(
    Object.entries(MODULE_SETTINGS).map(([key, setting]) => [key, setting.default]),
  ),
};
