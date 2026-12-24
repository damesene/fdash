/**
 * Type to filter (owner decision 2026-12-21, brief 11.6 and 11.7): typing in a file list filters
 * the active tab's listing by name. The public API of the module; everything else in this folder
 * is internal (AGENTS.md "Features are modules").
 *
 * Removing the module: delete this folder and `apps/web/src/modules/filter`, the lines that name
 * `filter` in `modules/registry.ts` and `modules/index.ts` here and in
 * `apps/web/src/modules/registry.ts`, and the e2e spec `e2e/filter.spec.ts` with its page object
 * `e2e/pages/filter-bar.ts`. `node tooling/check/module-removal.mjs filter` does the code part in a
 * scratch copy and type-checks it.
 */
export { type FilterControls, filterCommands } from "./filter-commands.ts";
export { filterEnter, queryLeavesParentRow } from "./filter-keys.ts";
export { FILTER_MODULE } from "./filter-module.ts";
export {
  closeFilter,
  type FilterState,
  filterNarrowing,
  NO_FILTERS,
  reconcileFilters,
  setFilter,
  type TabFilter,
  typeInFilter,
} from "./filter-state.ts";
