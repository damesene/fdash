/**
 * Command categories (owner decision 2026-12-21): plugin commands grouped into submenus by a
 * shared category id. Everything of the feature lives in this folder:
 *
 * - `feature.ts`: the switch (`COMMAND_CATEGORIES_FEATURE.enabled`);
 * - `well-known.ts`: titles and icons of fdash's own categories;
 * - `command-category.ts`: which category each id resolves to (`pluginCategories`, used once in
 *   `plugins/plugin-commands.ts`, which puts it on each plugin command);
 * - `group-by-category.ts`: menus group their plugin items (used once in `commands/menus.ts`);
 * - `categorized-title.ts`: "Category › Title" in flat lists.
 *
 * Off: set `enabled` to false; menus list plugin commands flat. Removed: delete this folder, the
 * `category` field of `Command`, the two call sites above and `categorizedTitle` in apps/web; the
 * manifest fields stay optional, so manifests keep loading.
 */
export { categorizedTitle } from "./categorized-title.ts";
export { type CommandCategory, pluginCategories } from "./command-category.ts";
export { COMMAND_CATEGORIES_FEATURE, type CommandCategoriesFeature } from "./feature.ts";
export { type CategoryGrouped, groupByCategory } from "./group-by-category.ts";
