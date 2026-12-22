import type { CoreModule } from "../core-module.ts";

/**
 * Job times as a module (owner decision 2026-12-21, ADR-0031): no commands, keys or entries; the
 * app's half adds when a job ran to its row in the jobs list (the job detail slot).
 */
export const JOB_TIMES_MODULE: CoreModule = { id: "job-times" };
