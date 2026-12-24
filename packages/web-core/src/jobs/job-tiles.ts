/**
 * A job as a tile (owner decision 2026-12-21): the jobs bar draws it as a chip, the jobs list as a
 * row, and both look alike: the same label, the same state, the same progress fill and the same
 * glyph commands (Start or Answer at the start, or a feature module's job action there, such as
 * Retry; Discard, Cancel or Remove, an X, at the end). Which job is which kind, and which
 * commands its glyphs run, is decided here once.
 */
import type { JobDto, JobLabelDto } from "@fdash-app/contracts";
import type { JobActionContribution } from "../modules/core-module.ts";
import { ENABLED_MODULES } from "../modules/registry.ts";
import { canCancel, isActiveJob, progressFraction } from "./job-list.ts";
import { isPartlyDone } from "./job-outcome.ts";
import type { WaitingJob } from "./waiting-jobs.ts";

/**
 * What a tile shows: `notStarted` a job waiting for Start (`waiting-jobs.ts`), `queued` an
 * hourglass, `running` its progress fill, `asking` a question waits for an answer, `failed` a
 * failed or interrupted job in the danger colour, `done` a full fill and a check, `partlyDone` a
 * job that ended well but skipped items or warned (`job-outcome.ts`), a full fill in a colour of its
 * own and a warning mark, `cancelled` a muted cancel mark.
 */
export type JobsBarKind =
  "notStarted" | "queued" | "running" | "asking" | "failed" | "done" | "partlyDone" | "cancelled";

export interface JobsBarItem {
  readonly jobId: string;
  readonly kind: JobsBarKind;
  /** What the job does, as the core describes it (rendered by `job-label.ts`). */
  readonly label: JobLabelDto;
  readonly createdAt: number;
  /** Done fraction from 0 to 1 of a running job when its totals are known; 1 for a done job. */
  readonly fraction?: number;
  /**
   * The command of the glyph at the tile's start: Start, Answer or a module's job action (its
   * `lead`, `JobActionContribution`); absent: none.
   */
  readonly leadCommandId?: string;
  /** The command of the X at the tile's end: Discard, Cancel or Remove; absent: none. */
  readonly endCommandId?: JobTileEndCommandId;
  /** The command the rest of a chip runs: the job's details in the jobs list. */
  readonly detailsCommandId: "job.showDetails";
}

const DETAILS = "job.showDetails" as const;

/** The commands the core puts at a tile's start (Start, Answer); a module's job action may too. */
export const JOB_TILE_LEAD_COMMAND_IDS = ["job.start", "job.answer"] as const;

/** The commands of the X at a tile's end. */
export const JOB_TILE_END_COMMAND_IDS = ["job.discard", "job.cancel", "job.remove"] as const;

type JobTileEndCommandId = (typeof JOB_TILE_END_COMMAND_IDS)[number];

/** A job waiting for Start: Start at the start, Discard at the end. */
export function waitingTile(waiting: WaitingJob): JobsBarItem {
  return {
    jobId: waiting.jobId,
    kind: "notStarted",
    label: waiting.label,
    createdAt: waiting.createdAt,
    leadCommandId: "job.start",
    endCommandId: "job.discard",
    detailsCommandId: DETAILS,
  };
}

/**
 * A job that is not finished for the user: queued, running, asking or cancelling, and a failed or
 * interrupted job until it is removed or retried (a retried one gives way to its retry).
 */
export function isPendingJob(job: JobDto): boolean {
  if (job.status === "draft") return false;
  if (isActiveJob(job)) return true;
  return (job.status === "failed" || job.status === "interrupted") && job.retriedAs === undefined;
}

/**
 * A job that is not waiting for Start as its tile; where the core puts no glyph at its start, the
 * first job action of an enabled module that applies to the job does.
 */
export function jobTile(
  job: JobDto,
  actions: readonly JobActionContribution[] = ENABLED_MODULES.jobActions,
): JobsBarItem {
  const tile = coreTile(job);
  if (tile.leadCommandId !== undefined) return tile;
  const lead = actions.find((action) => action.lead?.applies?.(job) === true);
  return lead === undefined ? tile : { ...tile, leadCommandId: lead.commandId };
}

function coreTile(job: JobDto): JobsBarItem {
  const base = {
    jobId: job.id,
    label: job.label,
    createdAt: job.createdAt,
    detailsCommandId: DETAILS,
  };
  const cancel = canCancel(job) ? { endCommandId: "job.cancel" as const } : {};
  const remove = { endCommandId: "job.remove" as const };
  switch (job.status) {
    case "draft":
    case "queued":
      return { ...base, kind: "queued", ...cancel };
    case "running":
    case "cancelling": {
      const fraction = progressFraction(job);
      return { ...base, kind: "running", ...(fraction === undefined ? {} : { fraction }), ...cancel };
    }
    case "waitingInput":
      return {
        ...base,
        kind: "asking",
        ...(job.question === undefined ? {} : { leadCommandId: "job.answer" as const }),
        ...cancel,
      };
    case "failed":
    case "interrupted":
      return { ...base, kind: "failed", ...remove };
    case "succeeded":
      return { ...base, kind: isPartlyDone(job) ? "partlyDone" : "done", fraction: 1, ...remove };
    case "cancelled":
      return { ...base, kind: "cancelled", ...remove };
  }
}

/** Newest first; ties by id, so the order is stable. */
export function newestFirst<T extends { readonly createdAt: number; readonly jobId: string }>(
  items: readonly T[],
): T[] {
  return [...items].sort(
    (a, b) => b.createdAt - a.createdAt || (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0),
  );
}
