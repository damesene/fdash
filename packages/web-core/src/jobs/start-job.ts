/**
 * The primary action of a job that has not started (owner decision 2026-12-21): "Start", an icon
 * button on its row in the jobs list and on its card. Which jobs wait unstarted and how each
 * starts is decided here, so a new kind of not-started job reuses the button: today only clipboard
 * drafts do, and starting one pastes it into the folder of the active tab (`clipboard.paste` on
 * that draft).
 */

import type { ClipboardContext } from "../clipboard/clipboard-commands.ts";
import { PASTE_COMMAND } from "../clipboard/clipboard-commands.ts";
import type { Command } from "../commands/command-registry.ts";

/** Whether the job a button acts on (`targetJobId`) has not started yet. */
function targetNotStarted(context: ClipboardContext): boolean {
  const { targetJobId } = context;
  return (
    targetJobId !== undefined && context.jobs.some((job) => job.id === targetJobId && job.status === "draft")
  );
}

export const START_JOB_COMMAND: Command<ClipboardContext> = {
  id: "job.start",
  titleKey: "commands.job.start",
  icon: "start",
  isEnabled: (context) => targetNotStarted(context) && PASTE_COMMAND.isEnabled?.(context) === true,
  run: async (context) => {
    if (targetNotStarted(context)) await PASTE_COMMAND.run(context);
  },
};
