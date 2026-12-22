/**
 * A finished job lingers on the jobs bar (owner decision 2026-12-21): when a job ends well (done
 * or cancelled) while the app watches, its chip stays for {@link JOB_CHIP_LINGER_MS} in its final
 * state (a done job full and checked), then leaves. A failed job keeps its chip until it is removed
 * or retried (`isPendingJob`). When the job ended comes from the job card state (`trackJobCards`),
 * and time is passed in (`now`, milliseconds), so the rule is tested without waiting.
 */
import type { JobDto } from "@fdash-app/contracts";
import { endedAt, type JobCardState } from "./job-cards.ts";

/** How long the chip of a job that ended well stays on the jobs bar. */
export const JOB_CHIP_LINGER_MS = 3000;

function endedWell(job: JobDto): boolean {
  return job.status === "succeeded" || job.status === "cancelled";
}

/** The ids of the jobs whose chips linger now. */
export function lingeringJobs(
  state: JobCardState,
  jobs: readonly JobDto[],
  now: number,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const job of jobs) {
    const at = endedAt(state, job.id);
    if (endedWell(job) && at !== undefined && now - at < JOB_CHIP_LINGER_MS) ids.add(job.id);
  }
  return ids;
}

/** Milliseconds until the next lingering chip leaves (the app renders again then); `undefined`: none. */
export function nextLingerChange(
  state: JobCardState,
  jobs: readonly JobDto[],
  now: number,
): number | undefined {
  let next: number | undefined;
  for (const job of jobs) {
    const at = endedAt(state, job.id);
    if (!endedWell(job) || at === undefined || now - at >= JOB_CHIP_LINGER_MS) continue;
    const wait = at + JOB_CHIP_LINGER_MS - now;
    next = next === undefined ? wait : Math.min(next, wait);
  }
  return next;
}
