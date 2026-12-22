/**
 * Command categories (owner decision 2026-12-21): plugin commands that name a category in their
 * manifest are listed in its submenu (two or more of them; one shows inline), and flat lists of
 * every command show "Category › Title". The public API of the module; everything else in this
 * folder is internal (AGENTS.md "Features are modules"). The module only assigns groups
 * (`CoreModule.pluginCommandGroups`); the core lists groups as submenus (`groupEntries`). The
 * manifest fields (`category`, `categories`) and their resolution (`resolveCommandCategories`)
 * are contracts and stay, so manifests keep loading without the module.
 *
 * Removing the module: delete this folder and `apps/web/src/modules/command-categories`, the
 * lines that name `command-categories` in `modules/registry.ts` and `modules/index.ts` here and in
 * `apps/web/src/modules/registry.ts`, and the e2e specs `e2e/*-command-categories.spec.ts`.
 * `pnpm check:module-removal command-categories` proves the rest.
 */
export { COMMAND_CATEGORIES_MODULE } from "./command-categories-module.ts";
