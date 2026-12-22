import {
  type DomainError,
  downloadInterrupted,
  type Job,
  type JobId,
  ok,
  type Result,
} from "@fdash-app/domain";
import type { JobSaver } from "./job-saver.ts";
import type { RunningJob } from "./running-job.ts";

/** The jobs a coordinator holds in memory: queued and running. */
export interface JobsInMemory {
  readonly queued: Job[];
  readonly running: Map<JobId, RunningJob>;
}

/**
 * Cancels a queued job (it ends at once) or asks a running job's worker to stop (it ends when the
 * worker exits). `undefined` when the job is neither queued nor running. Runs on the coordinator's
 * chain; `ended` hears a job that ended here.
 */
export async function cancelInMemory(
  id: JobId,
  jobs: JobsInMemory,
  saver: JobSaver,
  ended: (job: Job) => void,
): Promise<Result<void, DomainError> | undefined> {
  const at = jobs.queued.findIndex((job) => job.id === id);
  const queuedJob = jobs.queued[at];
  if (queuedJob !== undefined) {
    const cancelled = await saver.transitionAndSave(queuedJob, "cancelled");
    if (!cancelled.ok) return cancelled;
    jobs.queued.splice(at, 1);
    ended(cancelled.value);
    return ok();
  }
  const running = jobs.running.get(id);
  if (running === undefined) return undefined;
  if (running.job.status === "cancelling") return ok();
  const moved = await saver.transitionAndSave(running.job, "cancelling");
  if (!moved.ok) return moved;
  running.job = moved.value;
  running.question = undefined;
  running.handle?.cancel("user");
  return ok();
}

/**
 * Kills every running job's worker for a restart (brief 8.4) and settles the jobs: `interrupted`,
 * to be resumed after it, except downloads, which fail (their browser request ends with this
 * process, ADR-0033). Answers the jobs that ended.
 */
export async function interruptAll(jobs: JobsInMemory, saver: JobSaver): Promise<readonly Job[]> {
  const running = [...jobs.running.values()];
  // Removed first, so the exit each kill causes is not taken for a crash.
  jobs.running.clear();
  await Promise.all(running.flatMap((entry) => (entry.handle === undefined ? [] : [entry.handle.kill()])));
  const ended: Job[] = [];
  for (const entry of running) {
    const settled =
      entry.job.kind === "download"
        ? await saver.settleAndRemember(entry.job, "failed", downloadInterrupted("serverRestarted"))
        : await saver.settleAndRemember(entry.job, "interrupted");
    if (settled !== undefined) ended.push(settled);
  }
  return ended;
}
