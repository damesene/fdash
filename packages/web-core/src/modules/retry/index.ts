/**
 * Retry (owner decisions 2026-12-21): a failed or interrupted job offers Retry at the start of its
 * chip and row and on its outcome card. The public API of the module; everything else in this
 * folder is internal (AGENTS.md "Features are modules"). The core's `CoreClient.retryJob` and
 * `resumeJob` are core APIs the module calls.
 *
 * Removing the module: delete this folder and `apps/web/src/modules/retry`, the lines that name
 * `retry` in `modules/registry.ts` and `modules/index.ts` here and in
 * `apps/web/src/modules/registry.ts`, and the e2e specs `e2e/*-retry.spec.ts` with their page
 * object `e2e/pages/retry-jobs.ts`. `pnpm check:module-removal retry` proves the rest.
 */
export {
  canRetry,
  type RetryContext,
  type RetryControls,
  retryApplies,
  retryCommands,
} from "./retry-commands.ts";
export { RETRY_MODULE } from "./retry-module.ts";
