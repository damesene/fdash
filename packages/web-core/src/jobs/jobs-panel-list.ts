/**
 * The order of the jobs list (the desktop's jobs panel, the phone's sheet; owner decision
 * 2026-12-21): two groups, pending first (jobs waiting for Start, queued, running, asking, and
 * failed or interrupted ones not retried yet), then finished (done, cancelled, failed and retried),
 * each newest first, as the jobs bar orders its chips. Each job is a tile (`job-tiles.ts`), so a row
 * matches its chip.
 */
import type { JobDto } from "@fdash/contracts";
import { canClear } from "./job-list.ts";
import { isPendingJob, type JobsBarItem, jobTile, newestFirst, waitingTile } from "./job-tiles.ts";
import { waitingJobs } from "./waiting-jobs.ts";

export interface JobsPanelList {
  readonly pending: readonly JobsBarItem[];
  readonly finished: readonly JobsBarItem[];
  /** Whether "Clear finished" has anything to remove (done or cancelled jobs). */
  readonly clearable: boolean;
}

export function jobsPanelList(jobs: readonly JobDto[]): JobsPanelList {
  const pending = [...waitingJobs(jobs).map(waitingTile), ...jobs.filter(isPendingJob).map(jobTile)];
  const finished = jobs.filter((job) => job.status !== "draft" && !isPendingJob(job));
  return {
    pending: newestFirst(pending),
    finished: newestFirst(finished.map(jobTile)),
    clearable: jobs.some(canClear),
  };
}
