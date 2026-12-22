/**
 * "Clear finished" (owner decision 2026-12-21): a button on the jobs list's heading row removes
 * the done and cancelled jobs from the history; failed jobs stay. The public API of the module;
 * everything else in this folder is internal (AGENTS.md "Features are modules"). The core's
 * `CoreClient.clearFinishedJobs` (`POST /jobs/clear-finished`) is a core API the module calls.
 *
 * Removing the module: delete this folder and `apps/web/src/modules/clear-finished`, the lines
 * that name `clear-finished` in `modules/registry.ts` and `modules/index.ts` here and in
 * `apps/web/src/modules/registry.ts`, and the e2e specs `e2e/*-clear-finished.spec.ts` with their
 * page object `e2e/pages/clear-finished-button.ts`. `pnpm check:module-removal clear-finished`
 * proves the rest.
 */

export { type ClearFinishedControls, canClear, clearFinishedCommands } from "./clear-finished-commands.ts";
export { CLEAR_FINISHED_MODULE } from "./clear-finished-module.ts";
