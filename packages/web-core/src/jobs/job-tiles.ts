/**
 * A job as a tile (owner decision 2026-12-21): the jobs bar draws it as a chip, the jobs list as a
 * row, and both look alike: the same label, the same state, the same progress fill and the same
 * glyph commands (Start, Retry or Answer at the start; Discard, Cancel or Remove, an X, at the
 * end). Which job is which kind, and which commands its glyphs run, is decided here once.
 */
import type { JobDto, JobLabelDto } from "@fdash/contracts";
import { canCancel, canResume, canRetry, isActiveJob, progressFraction } from "./job-list.ts";
import type { WaitingJob } from "./waiting-jobs.ts";

/**
 * What a tile shows: `notStarted` a job waiting for Start (`waiting-jobs.ts`), `queued` an
 * hourglass, `running` its progress fill, `asking` a question waits for an answer, `failed` a
 * failed or interrupted job in the danger colour, `done` a full fill and a check, `cancelled` a
 * muted cancel mark.
 */
export type JobsBarKind = "notStarted" | "queued" | "running" | "asking" | "failed" | "done" | "cancelled";

export interface JobsBarItem {
  readonly jobId: string;
  readonly kind: JobsBarKind;
  /** What the job does, as the core describes it (rendered by `job-label.ts`). */
  readonly label: JobLabelDto;
  readonly createdAt: number;
  /**
   * When the job ran, as its row in the jobs list shows it (owner decision 2026-12-21): see
   * {@link jobTime}.
   */
  readonly time: number;
  /** Done fraction from 0 to 1 of a running job when its totals are known; 1 for a done job. */
  readonly fraction?: number;
  /** The command of the glyph at the tile's start: Start, Retry or Answer; absent: none. */
  readonly leadCommandId?: "job.start" | "job.retry" | "job.answer";
  /** The command of the X at the tile's end: Discard, Cancel or Remove; absent: none. */
  readonly endCommandId?: "job.discard" | "job.cancel" | "job.remove";
  /** The command the rest of a chip runs: the job's details in the jobs list. */
  readonly detailsCommandId: "job.showDetails";
}

const DETAILS = "job.showDetails" as const;

/** A job waiting for Start: Start at the start, Discard at the end. */
export function waitingTile(waiting: WaitingJob): JobsBarItem {
  return {
    jobId: waiting.jobId,
    kind: "notStarted",
    label: waiting.label,
    createdAt: waiting.createdAt,
    time: waiting.createdAt,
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

/** A job that is not waiting for Start as its tile. */
export function jobTile(job: JobDto): JobsBarItem {
  const base = {
    jobId: job.id,
    label: job.label,
    createdAt: job.createdAt,
    time: jobTime(job),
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
      return {
        ...base,
        kind: "failed",
        ...(canResume(job) || canRetry(job) ? { leadCommandId: "job.retry" as const } : {}),
        ...remove,
      };
    case "succeeded":
      return { ...base, kind: "done", fraction: 1, ...remove };
    case "cancelled":
      return { ...base, kind: "cancelled", ...remove };
  }
}

/**
 * When a job ran, for its row: a finished job (done, failed, interrupted, cancelled) when it
 * ended, a running one (also asking or cancelling) when it started, a waiting or queued one when
 * it was created. A time the core does not know yet falls back to the creation.
 */
export function jobTime(job: JobDto): number {
  switch (job.status) {
    case "succeeded":
    case "failed":
    case "interrupted":
    case "cancelled":
      return job.finishedAt ?? job.startedAt ?? job.createdAt;
    case "running":
    case "waitingInput":
    case "cancelling":
      return job.startedAt ?? job.createdAt;
    case "draft":
    case "queued":
      return job.createdAt;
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
