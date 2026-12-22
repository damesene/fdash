/**
 * The buttons of a job waiting for Start (owner decisions 2026-12-21, ADR-0027): "Start", the
 * primary icon button of its chip, row and card, and "Discard", the X. Both act on the job the
 * button belongs to (`targetJobId`) and on every kind of waiting job alike (`waiting-jobs.ts`):
 * Start runs it into the folder of the active tab (`POST /jobs/drafts/:id/start`; a clipboard
 * draft asks about conflicts there, a plugin's job uses its own policy), Discard removes it.
 */

import type { ClipboardContext } from "../clipboard/clipboard-commands.ts";
import type { Command } from "../commands/command-registry.ts";
import { writableActiveFolder } from "../targets/writable-location.ts";
import { isWaitingJob } from "./waiting-jobs.ts";

export const START_JOB_COMMAND: Command<ClipboardContext> = {
  id: "job.start",
  titleKey: "commands.job.start",
  icon: "start",
  isEnabled: (context) =>
    isWaitingJob(context.jobs, context.targetJobId) && writableActiveFolder(context) !== null,
  run: async (context) => {
    const targetDir = writableActiveFolder(context);
    const { targetJobId } = context;
    if (targetJobId !== undefined && isWaitingJob(context.jobs, targetJobId) && targetDir !== null)
      await context.clipboard.startDraft(targetJobId, targetDir);
  },
};

export const DISCARD_JOB_COMMAND: Command<ClipboardContext> = {
  id: "job.discard",
  titleKey: "commands.job.discard",
  icon: "discard",
  isEnabled: (context) => isWaitingJob(context.jobs, context.targetJobId),
  run: async (context) => {
    const { targetJobId } = context;
    if (targetJobId !== undefined && isWaitingJob(context.jobs, targetJobId))
      await context.clipboard.clearDraft(targetJobId);
  },
};

/** The buttons of a waiting job's row and card, in order: Start, then Discard (X). */
export const WAITING_JOB_COMMAND_IDS = ["job.start", "job.discard"] as const;
