/**
 * The one place web-core modules are wired in (AGENTS.md "Features are modules"): each entry is a
 * module and its on/off flag. Removing a module is deleting its folder and its lines here (its
 * import and its entry) and in `modules/index.ts`; `tooling/check/module-removal.mjs <name>`
 * proves the app still type-checks without it.
 */
import type { BrowseContext } from "../commands/browse-context.ts";
import type { Command } from "../commands/command-registry.ts";
import { BOOKMARKS_MODULE } from "./bookmarks/index.ts";
import { CLEAR_FINISHED_MODULE } from "./clear-finished/index.ts";
import { COMMAND_CATEGORIES_MODULE } from "./command-categories/index.ts";
import type {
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
import { EDGE_SWIPE_MODULE } from "./edge-swipe/index.ts";
import { FILTER_MODULE } from "./filter/index.ts";
import { FOLDER_DOWNLOAD_MODULE } from "./folder-download/index.ts";
import { JOB_TIMES_MODULE } from "./job-times/index.ts";
import { PLUGIN_REPOSITORIES_MODULE } from "./plugin-repositories/index.ts";
import { PULL_TO_REFRESH_MODULE } from "./pull-to-refresh/index.ts";
import { RETRY_MODULE } from "./retry/index.ts";
import { SHARE_TARGET_MODULE } from "./share-target/index.ts";
import { TAB_SETS_MODULE } from "./tab-sets/index.ts";
import { THUMBNAILS_MODULE } from "./thumbnails/index.ts";

export const MODULE_REGISTRY: Readonly<Record<string, ModuleEntry>> = {
  filter: { module: FILTER_MODULE, enabled: true },
  bookmarks: { module: BOOKMARKS_MODULE, enabled: true },
  "tab-sets": { module: TAB_SETS_MODULE, enabled: true },
  "job-times": { module: JOB_TIMES_MODULE, enabled: true },
  "clear-finished": { module: CLEAR_FINISHED_MODULE, enabled: true },
  retry: { module: RETRY_MODULE, enabled: true },
  "command-categories": { module: COMMAND_CATEGORIES_MODULE, enabled: true },
  "pull-to-refresh": { module: PULL_TO_REFRESH_MODULE, enabled: true },
  "edge-swipe": { module: EDGE_SWIPE_MODULE, enabled: true },
  "folder-download": { module: FOLDER_DOWNLOAD_MODULE, enabled: true },
  "share-target": { module: SHARE_TARGET_MODULE, enabled: true },
  thumbnails: { module: THUMBNAILS_MODULE, enabled: true },
  "plugin-repositories": { module: PLUGIN_REPOSITORIES_MODULE, enabled: true },
};

/** What the enabled modules of a registry contribute together. */
export interface ComposedModules {
  /** Ids of the enabled modules. */
  readonly ids: readonly string[];
  readonly keymap: Readonly<Record<string, readonly string[]>>;
  readonly actionBar: readonly ActionBarContribution[];
  readonly menus: readonly MenuContribution[];
  readonly jobActions: readonly JobActionContribution[];
  readonly pluginCommandGroups: readonly PluginCommandGroups[];
  readonly drawerSwipes: readonly DrawerSwipe[];
  /** The device settings the modules declare, with the module's id, in module order. */
  readonly deviceSettings: readonly (ModuleDeviceSetting & { readonly moduleId: string })[];
  /** The members the modules add to the web app manifest, merged in module order. */
  readonly webManifest: WebManifestMembers;
}

export function composeModules(registry: Readonly<Record<string, ModuleEntry>>): ComposedModules {
  const enabled: CoreModule[] = Object.values(registry)
    .filter((entry) => entry.enabled)
    .map((entry) => entry.module);
  return {
    ids: enabled.map((module) => module.id),
    keymap: Object.fromEntries(enabled.flatMap((module) => Object.entries(module.keymap ?? {}))),
    actionBar: enabled.flatMap((module) => module.actionBar ?? []),
    menus: enabled.flatMap((module) => module.menus ?? []),
    jobActions: enabled.flatMap((module) => module.jobActions ?? []),
    pluginCommandGroups: enabled.flatMap((module) =>
      module.pluginCommandGroups === undefined ? [] : [module.pluginCommandGroups],
    ),
    drawerSwipes: enabled.flatMap((module) => (module.drawerSwipe === undefined ? [] : [module.drawerSwipe])),
    deviceSettings: enabled.flatMap((module) =>
      (module.deviceSettings ?? []).map((setting) => ({ ...setting, moduleId: module.id })),
    ),
    webManifest: mergedManifest(enabled),
  };
}

/** The contributions of the modules switched on in {@link MODULE_REGISTRY}. */
export const ENABLED_MODULES: ComposedModules = composeModules(MODULE_REGISTRY);

/**
 * The commands of the enabled modules, built without services: for lists of every command (their
 * ids, titles and icons), never to run.
 */
export function moduleCommandsForListing(): readonly Command<BrowseContext>[] {
  return Object.values(MODULE_REGISTRY)
    .filter((entry) => entry.enabled)
    .flatMap((entry) => entry.module.commands?.(undefined as never) ?? []);
}

/** Whether the module `id` is registered and switched on (the app's half asks before it runs). */
export function isModuleEnabled(id: string): boolean {
  return ENABLED_MODULES.ids.includes(id);
}

/** The modules' web manifest members; a later module's member replaces an earlier one's. */
function mergedManifest(modules: readonly CoreModule[]): WebManifestMembers {
  const members: WebManifestMembers = {};
  for (const module of modules) Object.assign(members, module.webManifest);
  return members;
}
