import {
  type DomainError,
  domainError,
  downloadInterrupted,
  type Job,
  ok,
  type Result,
  transitionJob,
  uploadInterrupted,
} from "@fdash-app/domain";
import type { PluginTaskSupport } from "../plugins/plugin-tasks.ts";
import type { Clock } from "../ports/clock.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { WorkerPool } from "../ports/worker-pool.ts";
import { cannotRunReason } from "./job-rules.ts";
import type { JobSaver } from "./job-saver.ts";

export interface JobRecoveryDeps {
  readonly jobs: JobRepository;
  readonly pool: WorkerPool;
  readonly clock: Clock;
  readonly pluginTasks?: PluginTaskSupport;
}

/**
 * Startup recovery (brief 7.4): jobs left active by a previous run become `interrupted` (a plugin
 * task whose plugin was removed also `notResumable`, OQ-5), except uploads, which fail: their bytes
 * came from a browser request that is gone, so they cannot be resumed (ADR-0029), and downloads,
 * active or queued, whose browser request is gone too (ADR-0033); their
 * leftover workers and partial files are cleaned up, and the stored queued jobs that can run are
 * returned in the order they were created. A queued job that cannot run (its stored plan is
 * unreadable or in an older step format) fails with the reason instead.
 */
export async function recoverJobs(
  deps: JobRecoveryDeps,
  saver: JobSaver,
): Promise<Result<Job[], DomainError>> {
  const active = await deps.jobs.list({
    owner: "all",
    statuses: ["running", "cancelling", "waitingInput"],
  });
  if (!active.ok) return active;
  const interrupted: Job[] = [];
  for (const job of active.value) {
    if (job.kind === "upload") {
      await saver.settleAndRemember(job, "failed", uploadInterrupted("serverRestarted"));
      continue;
    }
    if (job.kind === "download") {
      await saver.settleAndRemember(job, "failed", downloadInterrupted("serverRestarted"));
      continue;
    }
    const next = await saver.settleAndRemember(job, "interrupted");
    if (next === undefined) continue;
    // OQ-5: a task whose plugin was removed cannot be resumed, only discarded.
    const reason = deps.pluginTasks?.interruptedReason(next);
    if (reason === undefined) {
      interrupted.push(next);
      continue;
    }
    const marked = { ...next, notResumable: { reason } };
    await saver.save(marked);
    interrupted.push(marked);
  }
  await deps.pool.cleanupOrphans(interrupted);
  const queued = await deps.jobs.list({ owner: "all", statuses: ["queued"] });
  if (!queued.ok) return queued;
  const runnable: Job[] = [];
  for (const job of [...queued.value].sort((a, b) => a.createdAt - b.createdAt)) {
    if (job.kind === "download") {
      const started = transitionJob(job, "running", { now: deps.clock.now() });
      if (started.ok) {
        await saver.settleAndRemember(started.value, "failed", downloadInterrupted("serverRestarted"));
      }
      continue;
    }
    const reason = cannotRunReason(job);
    if (reason === undefined) {
      runnable.push(job);
      continue;
    }
    const started = transitionJob(job, "running", { now: deps.clock.now() });
    if (!started.ok) continue;
    await saver.settleAndRemember(
      started.value,
      "failed",
      domainError("UNSUPPORTED", `This job cannot run: ${reason}`, {
        jobId: job.id,
        reason: "notResumable",
      }),
    );
  }
  return ok(runnable);
}
