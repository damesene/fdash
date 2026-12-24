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
import type { Logger } from "../ports/logger.ts";
import type { WorkerPool } from "../ports/worker-pool.ts";
import { cannotRunReason } from "./job-rules.ts";
import type { JobSaver } from "./job-saver.ts";
import { settlePreparedRetries } from "./prepared-retries.ts";

export interface JobRecoveryDeps {
  readonly jobs: JobRepository;
  readonly pool: WorkerPool;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly pluginTasks?: PluginTaskSupport;
}

/**
 * Starts to remove the temporary files that jobs of an earlier run had to leave, and goes on in the
 * background. They are forgotten only when that succeeded; otherwise the next start tries again.
 * Resolves once the pool knows them, so a job of theirs that runs again waits for it.
 */
async function removeLeftFiles({ jobs, pool, logger }: JobRecoveryDeps): Promise<void> {
  const left = await jobs.leftFiles();
  if (!left.ok) {
    logger.warn("Cannot read which files jobs left behind", { error: left.error });
    return;
  }
  if (left.value.length === 0) return;
  void pool.removeLeftFiles(left.value).then(async (removed) => {
    if (!removed) return;
    const forgotten = await jobs.forgetLeftFiles(left.value.map(({ jobId }) => jobId));
    if (!forgotten.ok) logger.warn("Cannot forget removed files", { error: forgotten.error });
  });
}

/**
 * Kills leftover workers and starts to search the folders of `interrupted` jobs for temporary files.
 * A search can be cut off (a killed worker, a disk that hangs, too many entries), and a job that was
 * resumed and ended meanwhile is not searched at the next start any more. So each is marked until its
 * search has ended well, and a marked job that is no longer interrupted is searched again at each start
 * until then, or until the job leaves the history.
 */
async function removePartialFiles(deps: JobRecoveryDeps, interrupted: readonly Job[]): Promise<void> {
  const { jobs, pool, logger } = deps;
  const note = (done: Result<unknown, DomainError>) => {
    if (!done.ok) logger.warn("Cannot note which jobs are still to be searched", { error: done.error });
  };
  const ids = interrupted.map(({ id }) => id);
  const marked = await jobs.unsearchedJobs();
  note(marked);
  const again: Job[] = [];
  for (const id of marked.ok ? marked.value : []) {
    const job = ids.includes(id) ? undefined : await jobs.get(id);
    if (job?.ok === true) again.push(job.value);
  }
  if (ids.length > 0) note(await jobs.markUnsearched(ids));
  const { searched } = await pool.cleanupOrphans(interrupted);
  void searched.then(async (complete) => {
    if (complete && ids.length > 0) note(await jobs.clearUnsearched(ids));
  });
  if (again.length === 0) return;
  void pool.searchAgain(again).then(async (done) => {
    const jobIds = again.map(({ id }) => id).filter((id) => !done.includes(id));
    if (jobIds.length > 0)
      logger.warn("Folders of these jobs are searched again at the next start", { jobIds });
    if (done.length > 0) note(await jobs.clearUnsearched(done));
  });
}

/**
 * Startup recovery (brief 7.4): jobs left active by a previous run become `interrupted` (a plugin
 * task whose plugin was removed also `notResumable`, OQ-5), except uploads, which fail: their bytes
 * came from a browser request that is gone, so they cannot be resumed (ADR-0029), and downloads,
 * active or queued, whose browser request is gone too (ADR-0033); their
 * leftover workers and partial files are cleaned up, like files that failed jobs had to leave, and the stored queued jobs that can run are
 * returned in the order they were created. A queued job that cannot run (its stored plan is
 * unreadable or in an older step format) fails with the reason instead.
 */
export async function recoverJobs(
  deps: JobRecoveryDeps,
  saver: JobSaver,
): Promise<Result<Job[], DomainError>> {
  await settlePreparedRetries(deps);
  // Interrupted by an earlier stop: the server that started after it may have ended before it had
  // removed their partial files.
  const before = await deps.jobs.list({ owner: "all", statuses: ["interrupted"] });
  if (!before.ok) return before;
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
  await removePartialFiles(deps, [...before.value, ...interrupted]);
  await removeLeftFiles(deps);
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
