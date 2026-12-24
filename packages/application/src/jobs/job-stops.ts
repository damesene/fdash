import {
  type DomainError,
  downloadInterrupted,
  type Job,
  type JobId,
  ok,
  type Result,
} from "@fdash-app/domain";
import type { JobRepository } from "../ports/job-repository.ts";
import type { Logger } from "../ports/logger.ts";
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
 * Stops every running job's worker for a restart (brief 8.4) and settles the jobs: `interrupted`,
 * to be resumed after it, except downloads, which fail (their browser request ends with this
 * process, ADR-0033). A worker is asked to stop first, so the steps it finished are saved and need
 * not be found again by a resume. A job whose worker cannot be ended keeps its stored status, except
 * a download: the next start takes it for one that was running, and lets nothing work on it beside
 * that worker (`recoverJobs`). Answers the jobs that ended.
 */
export async function interruptAll(
  jobs: JobsInMemory,
  saver: JobSaver,
  deps: { readonly jobs: JobRepository; readonly logger: Logger },
): Promise<readonly Job[]> {
  const running = [...jobs.running.values()];
  const left = new Set<JobId>();
  await Promise.all(
    running.map(async (entry) => {
      entry.lastSteps = [];
      if ((await entry.handle?.stop()) === false) left.add(entry.job.id);
    }),
  );
  // Now removed, so an exit reported late is not taken for a crash.
  jobs.running.clear();
  const ended: Job[] = [];
  for (const entry of running) {
    if (entry.lastSteps !== undefined && entry.lastSteps.length > 0) {
      const { id: jobId } = entry.job;
      const saved = await deps.jobs.saveSteps(jobId, entry.lastSteps);
      if (!saved.ok) deps.logger.error("Cannot record job steps", { jobId, error: saved.error });
    }
    if (left.has(entry.job.id)) {
      const { id: jobId } = entry.job;
      deps.logger.error("A killed worker does not end; the server stops without it", { jobId });
      if (entry.job.kind !== "download") continue;
    }
    const settled =
      entry.job.kind === "download"
        ? await saver.settleAndRemember(entry.job, "failed", downloadInterrupted("serverRestarted"))
        : await saver.settleAndRemember(entry.job, "interrupted");
    if (settled !== undefined) ended.push(settled);
  }
  return ended;
}
