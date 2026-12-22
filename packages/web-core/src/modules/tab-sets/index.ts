/**
 * Saved tab sets (ADR-0031): the folders of both panels' tabs under a name (a collection of the
 * per-user data store, contracts `modules/tab-sets`), saved from the tab menu, opened or added from
 * the menu "Tab sets…" and the places view, and listed in the folder picker. The public API of the
 * module.
 *
 * Removing the module: delete this folder, `apps/web/src/modules/tab-sets` and
 * `packages/contracts/src/modules/tab-sets`, the lines that name `tab-sets` in the
 * `modules/registry.ts` and `modules/index.ts` files of web-core and contracts and in
 * `apps/web/src/modules/registry.ts`, and the e2e specs `e2e/*-tab-sets.spec.ts` with the page
 * objects `e2e/pages/tab-sets-*.ts`. `pnpm check:module-removal tab-sets` proves the rest.
 */
export {
  type StoredTabSet,
  type TabSetControls,
  type TabsBefore,
  tabSetCommands,
} from "./tab-set-commands.ts";
export { addTabSet, openTabSet, type TabSetContent, tabSetOf } from "./tab-set-content.ts";
export { TAB_SET_ROW_ACTION, type TabSetRow, type TabSetRowAction, tabSetRows } from "./tab-set-rows.ts";
export { TAB_SETS_MODULE } from "./tab-sets-module.ts";
