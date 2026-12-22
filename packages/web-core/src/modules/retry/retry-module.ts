import type { CoreModule } from "../core-module.ts";
import { retryApplies, retryCommands } from "./retry-commands.ts";

/**
 * Retry as a module (owner decisions 2026-12-21, ADR-0031): the glyph at the start of a failed or
 * interrupted job's tile, in the danger colour, and a button on its outcome card. No default keys.
 */
export const RETRY_MODULE: CoreModule = {
  id: "retry",
  jobActions: [
    {
      commandId: "job.retry",
      textKey: "jobs.retry",
      labelKey: "jobs.retryJob",
      lead: { applies: retryApplies, icon: "retry", tone: "danger" },
      card: true,
    },
  ],
  commands: retryCommands,
};
