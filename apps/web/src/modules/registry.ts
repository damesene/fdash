/**
 * The one place the app's halves of feature modules are wired in (AGENTS.md "Features are
 * modules"). A module runs only while its web-core half is switched on (`isModuleEnabled`, the flag
 * in `packages/web-core/src/modules/registry.ts`). Removing a module is deleting its folder and its
 * lines here (its import and its entry); `tooling/check/module-removal.mjs <name>` proves it.
 */
import { isModuleEnabled } from "@fdash-app/web-core";
import { BOOKMARKS_WEB_MODULE } from "./bookmarks/index.ts";
import { CLEAR_FINISHED_WEB_MODULE } from "./clear-finished/index.ts";
import { COMMAND_CATEGORIES_WEB_MODULE } from "./command-categories/index.ts";
import { EDGE_SWIPE_WEB_MODULE } from "./edge-swipe/index.ts";
import { FILTER_WEB_MODULE } from "./filter/index.ts";
import { FOLDER_DOWNLOAD_WEB_MODULE } from "./folder-download/index.ts";
import { JOB_TIMES_WEB_MODULE } from "./job-times/index.ts";
import { PLUGIN_REPOSITORIES_WEB_MODULE } from "./plugin-repositories/index.ts";
import { PULL_TO_REFRESH_WEB_MODULE } from "./pull-to-refresh/index.ts";
import { RETRY_WEB_MODULE } from "./retry/index.ts";
import { SHARE_TARGET_WEB_MODULE } from "./share-target/index.ts";
import { TAB_SETS_WEB_MODULE } from "./tab-sets/index.ts";
import { THUMBNAILS_WEB_MODULE } from "./thumbnails/index.ts";
import type { WebModule } from "./web-module.ts";

const WEB_MODULES: Readonly<Record<string, WebModule>> = {
  filter: FILTER_WEB_MODULE,
  bookmarks: BOOKMARKS_WEB_MODULE,
  "tab-sets": TAB_SETS_WEB_MODULE,
  "job-times": JOB_TIMES_WEB_MODULE,
  "clear-finished": CLEAR_FINISHED_WEB_MODULE,
  retry: RETRY_WEB_MODULE,
  "command-categories": COMMAND_CATEGORIES_WEB_MODULE,
  "pull-to-refresh": PULL_TO_REFRESH_WEB_MODULE,
  "edge-swipe": EDGE_SWIPE_WEB_MODULE,
  "folder-download": FOLDER_DOWNLOAD_WEB_MODULE,
  "share-target": SHARE_TARGET_WEB_MODULE,
  thumbnails: THUMBNAILS_WEB_MODULE,
  "plugin-repositories": PLUGIN_REPOSITORIES_WEB_MODULE,
};

/** The modules that run: registered here and switched on in web-core. */
export function enabledWebModules(
  modules: Readonly<Record<string, WebModule>> = WEB_MODULES,
  enabled: (id: string) => boolean = isModuleEnabled,
): readonly WebModule[] {
  return Object.values(modules).filter((module) => enabled(module.id));
}
