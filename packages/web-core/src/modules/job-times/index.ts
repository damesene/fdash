/**
 * Job times (owner decision 2026-12-21): a row of the jobs list says when its job ran, after its
 * state ("Done · 4:42 PM"). The public API of the module; everything else in this folder is
 * internal (AGENTS.md "Features are modules").
 *
 * Removing the module: delete this folder and `apps/web/src/modules/job-times`, the lines that
 * name `job-times` in `modules/registry.ts` and `modules/index.ts` here and in
 * `apps/web/src/modules/registry.ts`, and the e2e specs `e2e/*-job-times.spec.ts` with their page
 * object `e2e/pages/job-times-rows.ts`. `pnpm check:module-removal job-times` proves the rest.
 */
export { jobTime } from "./job-time.ts";
export { JOB_TIMES_MODULE } from "./job-times-module.ts";
