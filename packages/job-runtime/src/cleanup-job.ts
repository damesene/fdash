import { type PartialFilePlace, removePartialFiles } from "@fdash-app/adapters-node";
import type { CancellationSignal, RootRegistry } from "@fdash-app/application";
import type { WorkerJob } from "@fdash-app/contracts";
import { fromPathDto } from "@fdash-app/core-api/wire";
import { domainError, type JobId } from "@fdash-app/domain";
import type { ExecutionOutcome } from "./executor/types.ts";

type CleanupJob = Extract<WorkerJob, { kind: "cleanup" }>;

/**
 * Removes the partial files of interrupted jobs (P-8), job by job; stops between jobs when
 * cancelled, and fails at the end when something could not be cleaned up. `removed` is told how many files of each job went away (when any did).
 */
export async function runCleanupJob(
  job: CleanupJob,
  roots: RootRegistry,
  signal: CancellationSignal,
  removed: (interruptedJobId: string, count: number) => void,
): Promise<ExecutionOutcome> {
  let complete = true;
  for (const entry of job.jobs) {
    if (signal.aborted) return { status: "cancelled", result: {} };
    const places: PartialFilePlace[] = [];
    for (const place of entry.places) {
      const dir = fromPathDto(place.dir);
      if (dir.ok) places.push({ dir: dir.value, deep: place.deep });
    }
    const result = await removePartialFiles(roots, entry.jobId as JobId, places);
    if (result.removed > 0) removed(entry.jobId, result.removed);
    if (!result.complete) complete = false;
  }
  if (!complete) {
    const error = domainError("IO_ERROR", "Some folders could not be cleaned up");
    return { status: "failed", result: {}, error };
  }
  return { status: "succeeded", result: {} };
}
