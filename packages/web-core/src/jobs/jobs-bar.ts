/**
 * The jobs bar (owner decision 2026-12-21): a bar of its own that lists, as chips, every job that
 * has not finished: jobs waiting for Start (clipboard drafts and plugins' jobs), queued, running and asking jobs, and failed
 * or interrupted jobs until the user removes them. Finished jobs (done, cancelled) never show. The
 * newest chip comes first (leftmost). Each chip says what it is (`kind`), how far it got
 * (`fraction`) and which command its glyph buttons run on it (`targetJobId`: the chip's job); the
 * app draws the chips and runs the commands by id. The phone shows the bar above its action bar,
 * the desktop above its function keys; the bar is absent while it has no chips.
 */

import type { JobDto } from "@fdash/contracts";
import type { ClipboardDraft } from "../clipboard/clipboard.ts";
import type { BarBadge, BarItem } from "../commands/bar-items.ts";
import type { JobsSummary } from "./job-cards.ts";
import { canCancel, canResume, canRetry, progressFraction } from "./job-list.ts";
import { type WaitingJob, waitingJobs } from "./waiting-jobs.ts";

/**
 * What a chip shows: `notStarted` a job waiting for Start (`waiting-jobs.ts`), `queued` an
 * hourglass, `running` its progress fill, `asking` a question waits for an answer, `failed` a
 * failed or interrupted job in the danger colour.
 */
export type JobsBarKind = "notStarted" | "queued" | "running" | "asking" | "failed";

export interface JobsBarItem {
  readonly jobId: string;
  readonly kind: JobsBarKind;
  /** The job's label from the core; a draft's label is made from `draft` by the app (translated). */
  readonly label: string;
  /** The clipboard draft a not-started chip stands for; absent for a plugin's waiting job. */
  readonly draft?: ClipboardDraft;
  readonly createdAt: number;
  /** Done fraction from 0 to 1 of a running job, when its totals are known. */
  readonly fraction?: number;
  /** The command of the glyph at the chip's start: Start, Retry or Answer; absent: none. */
  readonly leadCommandId?: "job.start" | "job.retry" | "job.answer";
  /** The command of the X at the chip's end: Discard, Cancel or Remove; absent: none. */
  readonly endCommandId?: "job.discard" | "job.cancel" | "job.remove";
  /** The command the rest of the chip runs: the job's details in the jobs list. */
  readonly detailsCommandId: "job.showDetails";
}

const DETAILS = "job.showDetails" as const;

function waitingItem(waiting: WaitingJob): JobsBarItem {
  return {
    jobId: waiting.jobId,
    kind: "notStarted",
    label: waiting.label,
    ...(waiting.clipboard === undefined ? {} : { draft: waiting.clipboard }),
    createdAt: waiting.createdAt,
    leadCommandId: "job.start",
    endCommandId: "job.discard",
    detailsCommandId: DETAILS,
  };
}

/** A job that is not a draft as its chip, or `undefined` when it finished well (no chip). */
function jobItem(job: JobDto): JobsBarItem | undefined {
  const base = { jobId: job.id, label: job.label, createdAt: job.createdAt, detailsCommandId: DETAILS };
  const cancel = canCancel(job) ? { endCommandId: "job.cancel" as const } : {};
  switch (job.status) {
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
      // A retried failed job leaves the bar: its retry has a chip of its own.
      if (job.retriedAs !== undefined) return undefined;
      return {
        ...base,
        kind: "failed",
        ...(canResume(job) || canRetry(job) ? { leadCommandId: "job.retry" as const } : {}),
        endCommandId: "job.remove",
      };
    case "draft":
    case "succeeded":
    case "cancelled":
      return undefined;
  }
}

/** The bar's chips now, newest first; empty while nothing is pending (the bar hides). */
export function jobsBarItems(jobs: readonly JobDto[]): readonly JobsBarItem[] {
  const drafts = waitingJobs(jobs).map(waitingItem);
  const others = jobs.flatMap((job) => {
    if (job.status === "draft") return [];
    const item = jobItem(job);
    return item === undefined ? [] : [item];
  });
  return [...drafts, ...others].sort(
    (a, b) => b.createdAt - a.createdAt || (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0),
  );
}

/**
 * The bar's "All jobs" button at its right end: it opens the whole jobs list (`jobs.toggle`), with
 * one count of what is pending (running, queued, asking, not started) and one of the failed jobs
 * in the danger colour; its accessible name says what they count ("All jobs (1 running, 1
 * failed)").
 */
export function jobsBarAllItem(summary: JobsSummary, enabled: boolean): BarItem {
  const nameParts = [
    { labelKey: "jobs.running", count: summary.active - summary.queued },
    { labelKey: "jobs.queued", count: summary.queued },
    { labelKey: "jobs.waiting", count: summary.waiting },
    { labelKey: "jobs.failed", count: summary.failed },
  ].filter((part) => part.count > 0);
  const pending = summary.active + summary.waiting;
  const badges: BarBadge[] = [
    ...(pending > 0 ? [{ count: pending, tone: "default" as const }] : []),
    ...(summary.failed > 0 ? [{ count: summary.failed, tone: "danger" as const }] : []),
  ];
  return { commandId: "jobs.toggle", labelKey: "jobs.all", enabled, badges, nameParts };
}
