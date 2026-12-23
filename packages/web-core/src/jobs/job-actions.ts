/**
 * How every job action is drawn, in one model (`JobActionContribution`): the core's below and the
 * enabled modules' (`ENABLED_MODULES.jobActions`). The jobs bar, the jobs list and the outcome
 * cards look a command up here by id; a command without its entry is a bug (a test lists every
 * command a tile, a row or a card can show), never a raw id on screen.
 */
import type { JobActionContribution, JobActionLook } from "../modules/core-module.ts";
import { ENABLED_MODULES } from "../modules/registry.ts";

/**
 * The core's job actions: Start and Answer as the glyph at a tile's start (Start filled, Answer in
 * the accent), Discard, Cancel and Remove as its X, a plugin task's Report and Review and Dismiss
 * as text buttons, in the order an outcome card shows them (`card`).
 */
export const CORE_JOB_ACTIONS: readonly JobActionContribution[] = [
  { commandId: "job.start", labelKey: "jobs.startHereJob", lead: { icon: "start", tone: "primary" } },
  { commandId: "job.answer", labelKey: "jobs.answerJob", lead: { icon: "answer", tone: "accent" } },
  { commandId: "job.discard", labelKey: "jobs.discardJob" },
  { commandId: "job.cancel", labelKey: "jobs.cancelJob" },
  { commandId: "job.remove", labelKey: "jobs.removeJob" },
  { commandId: "job.showReport", textKey: "jobs.report", labelKey: "jobs.reportJob", card: true },
  { commandId: "job.reviewPlan", textKey: "jobs.reviewPlan", labelKey: "jobs.reviewPlanJob", card: true },
  { commandId: "job.dismissCard", textKey: "jobs.dismiss", labelKey: "jobs.dismissJob", card: true },
];

/** Every job action: the core's, then the enabled modules'. */
export const JOB_ACTIONS: readonly JobActionContribution[] = [
  ...CORE_JOB_ACTIONS,
  ...ENABLED_MODULES.jobActions,
];

function missing(commandId: string, what: string): Error {
  return new Error(`Job command '${commandId}' has no ${what} (JobActionContribution)`);
}

/** The job action of a command; throws when it has none (a bug the presentation test catches). */
export function jobAction(
  commandId: string,
  actions: readonly JobActionContribution[] = JOB_ACTIONS,
): JobActionContribution {
  const action = actions.find((candidate) => candidate.commandId === commandId);
  if (action === undefined) throw missing(commandId, "presentation");
  return action;
}

/** The glyph of a command at the start of a tile; throws when it declares none. */
export function jobActionLook(
  commandId: string,
  actions: readonly JobActionContribution[] = JOB_ACTIONS,
): JobActionLook {
  const lead = jobAction(commandId, actions).lead;
  if (lead === undefined) throw missing(commandId, "lead glyph");
  return { icon: lead.icon, tone: lead.tone };
}

/** The key of a command's text as a text button; throws when it declares none. */
export function jobActionTextKey(
  commandId: string,
  actions: readonly JobActionContribution[] = JOB_ACTIONS,
): string {
  const textKey = jobAction(commandId, actions).textKey;
  if (textKey === undefined) throw missing(commandId, "button text");
  return textKey;
}
