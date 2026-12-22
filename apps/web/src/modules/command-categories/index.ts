/**
 * Command categories, the app's half (owner decision 2026-12-21; web-core
 * `modules/command-categories` assigns the groups): the titles of fdash's well-known categories.
 * The only file other code may import; `modules/registry.ts` does. See web-core's
 * `modules/command-categories/index.ts` for how to remove the module.
 */
import type { WebModule } from "../web-module.ts";
import { COMMAND_CATEGORIES_STRINGS } from "./command-categories-strings.ts";

export const COMMAND_CATEGORIES_WEB_MODULE: WebModule = {
  id: "command-categories",
  strings: COMMAND_CATEGORIES_STRINGS,
  create: () => ({ subscribe: () => () => undefined }),
};
