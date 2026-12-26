import type { JobDto } from "@fdash-app/contracts";

/**
 * What the lists of jobs tell of a plan that still waits for its answer in this window. The job of a plan has the plan's id; the
 * task that proposed it is gone once the plan was answered (ADR-0045).
 */
export function planAnswered(
  before: readonly JobDto[],
  now: readonly JobDto[],
  planId: string,
): "started" | "discarded" | undefined {
  if (now.some(({ id }) => id === planId)) return "started";
  const isProposed = (jobs: readonly JobDto[]) => jobs.some(({ result }) => result?.planId === planId);
  return isProposed(before) && !isProposed(now) ? "discarded" : undefined;
}
