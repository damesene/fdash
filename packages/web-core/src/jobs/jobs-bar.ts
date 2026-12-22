/**
 * The jobs bar (owner decision 2026-12-21): a bar of its own that lists, as chips, every job that
 * has not finished: jobs waiting for Start (clipboard drafts and plugins' jobs), queued, running and
 * asking jobs, and failed or interrupted jobs until the user removes or retries them. A job that
 * finishes well (done, cancelled) while the app watches keeps its chip, in its final state, for
 * `JOB_CHIP_LINGER_MS` (`job-linger.ts`), then leaves. The newest chip comes first (leftmost).
 * Each chip is a tile (`job-tiles.ts`), the same the jobs list draws as a row. The phone shows the
 * bar above its action bar, the desktop above its function keys; the bar is absent while it has no
 * chips.
 */
import type { JobDto } from "@fdash-app/contracts";
import type { BarBadge, BarItem } from "../commands/bar-items.ts";
import type { JobsSummary } from "./job-cards.ts";
import { isPendingJob, type JobsBarItem, jobTile, newestFirst, waitingTile } from "./job-tiles.ts";
import { waitingJobs } from "./waiting-jobs.ts";

/**
 * The bar's chips now, newest first: the pending jobs and those that finished well a moment ago
 * (`lingering`, their ids); empty while there are none (the bar hides).
 */
export function jobsBarItems(
  jobs: readonly JobDto[],
  lingering: ReadonlySet<string> = new Set(),
): readonly JobsBarItem[] {
  const drafts = waitingJobs(jobs).map(waitingTile);
  const others = jobs
    .filter((job) => isPendingJob(job) || (lingering.has(job.id) && job.status !== "draft"))
    .map((job) => jobTile(job));
  return newestFirst([...drafts, ...others]);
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
