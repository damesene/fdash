import { type PartialFilePlace, removeExactPartialFiles, removePartialFiles } from "@fdash-app/adapters-node";
import type { CancellationSignal, RootRegistry } from "@fdash-app/application";
import type { WorkerJob } from "@fdash-app/contracts";
import { fromPathDto } from "@fdash-app/core-api/wire";
import { domainError, type JobId, type VfsPath } from "@fdash-app/domain";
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
    const files: VfsPath[] = [];
    for (const file of entry.files) {
      const path = fromPathDto(file);
      if (path.ok) files.push(path.value);
    }
    const jobId = entry.jobId as JobId;
    const found = await removePartialFiles(
      roots,
      jobId,
      places,
      entry.unbounded === true ? Number.POSITIVE_INFINITY : undefined,
    );
    const exact = await removeExactPartialFiles(roots, jobId, files);
    const count = found.removed + exact.removed;
    if (count > 0) removed(entry.jobId, count);
    if (!found.complete || !exact.complete) complete = false;
  }
  if (!complete) {
    const error = domainError("IO_ERROR", "Some folders could not be cleaned up");
    return { status: "failed", result: {}, error };
  }
  return { status: "succeeded", result: {} };
}
