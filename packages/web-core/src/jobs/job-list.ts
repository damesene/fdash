import type { JobDto, JobStatusDto, WsServerMessage } from "@fdash/contracts";

/**
 * The user's jobs as the UI shows them (brief 11.8): loaded over HTTP, then kept current by
 * WebSocket events. Pure functions; the app keeps the list in its query cache.
 */

const ACTIVE: ReadonlySet<JobStatusDto> = new Set(["queued", "running", "waitingInput", "cancelling"]);

/** A job that still runs or waits (counts in the drawer's badge). */
export function isActiveJob(job: JobDto): boolean {
  return ACTIVE.has(job.status);
}

export function canCancel(job: JobDto): boolean {
  return job.status === "queued" || job.status === "running" || job.status === "waitingInput";
}

export function canResume(job: JobDto): boolean {
  return job.status === "interrupted" && job.notResumable === undefined;
}

/**
 * A failed job the core can run again as a new job (`POST /jobs/:id/retry`): one that ran a plan
 * and was not retried yet (a retried job stays in the list, the bar shows its retry).
 */
export function canRetry(job: JobDto): boolean {
  return job.status === "failed" && job.kind === "plan" && job.retriedAs === undefined;
}

/** Finished and interrupted jobs can be removed from the list (an interrupted one is cancelled). */
export function canDiscard(job: JobDto): boolean {
  return !isActiveJob(job) && job.status !== "draft";
}

/** A job "Clear finished" removes: one that ended well (failed ones stay, they carry Retry). */
export function canClear(job: JobDto): boolean {
  return job.status === "succeeded" || job.status === "cancelled";
}

/** Active jobs first, then the newest. */
export function sortJobs(jobs: readonly JobDto[]): readonly JobDto[] {
  return [...jobs].sort(
    (a, b) =>
      Number(isActiveJob(b)) - Number(isActiveJob(a)) || b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1),
  );
}

/** Done fraction from 0 to 1 by bytes, else by items; `undefined` while the totals are unknown. */
export function progressFraction(job: JobDto): number | undefined {
  const { bytesDone, bytesTotal, itemsDone, itemsTotal } = job.progress;
  if (bytesTotal !== undefined && bytesTotal > 0) return Math.min(1, bytesDone / bytesTotal);
  if (itemsTotal !== undefined && itemsTotal > 0) return Math.min(1, itemsDone / itemsTotal);
  if (job.status === "succeeded") return 1;
  return undefined;
}

/**
 * Applies a job event to the list; other events leave it unchanged (the same array). A
 * `job.updated` without a question keeps the one already known while the job still waits: the
 * question may arrive first. `job.removed` drops the job (removed here or in another browser).
 */
export function applyJobEvent(jobs: readonly JobDto[], message: WsServerMessage): readonly JobDto[] {
  if (message.type === "job.removed") {
    const { id } = message.payload;
    return jobs.some((job) => job.id === id) ? jobs.filter((job) => job.id !== id) : jobs;
  }
  if (message.type === "job.updated") {
    const incoming = message.payload.job;
    const known = jobs.find((job) => job.id === incoming.id);
    const merged =
      incoming.question === undefined && incoming.status === "waitingInput" && known?.question !== undefined
        ? { ...incoming, question: known.question }
        : incoming;
    return known === undefined ? [...jobs, merged] : jobs.map((job) => (job.id === merged.id ? merged : job));
  }
  if (message.type === "job.progress") {
    const { id, progress } = message.payload;
    return patch(jobs, id, (job) => ({ ...job, progress }));
  }
  if (message.type === "job.question") {
    const { id, question } = message.payload;
    return patch(jobs, id, (job) => ({ ...job, status: "waitingInput", question }));
  }
  return jobs;
}

function patch(jobs: readonly JobDto[], id: string, change: (job: JobDto) => JobDto): readonly JobDto[] {
  return jobs.some((job) => job.id === id) ? jobs.map((job) => (job.id === id ? change(job) : job)) : jobs;
}

/** A job that ended, so listings may have changed (refreshed until file watching arrives in M4). */
export function isFinished(job: JobDto): boolean {
  return job.status === "succeeded" || job.status === "failed" || job.status === "cancelled";
}
