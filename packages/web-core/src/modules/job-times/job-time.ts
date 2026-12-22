import type { JobDto } from "@fdash-app/contracts";

/**
 * When a job ran, for its row in the jobs list (owner decision 2026-12-21): a finished job (done,
 * failed, interrupted, cancelled) when it ended, a running one (also asking or cancelling) when it
 * started, a waiting or queued one when it was created. A time the core does not know yet falls
 * back to the creation.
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
