import {
  type DomainError,
  type DownloadRun,
  domainError,
  err,
  type Job,
  type JobId,
  ok,
  type Result,
} from "@fdash-app/domain";
import type { JobAnswer } from "../jobs.ts";
import type { PluginTaskSupport } from "../plugins/plugin-tasks.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { Logger } from "../ports/logger.ts";
import type { WorkerEvent, WorkerHandle, WorkerPool } from "../ports/worker-pool.ts";
import { NO_COMPLETED_STEPS, storedCompletedSteps } from "./completed-steps.ts";
import { answerProblem, type Lane } from "./job-rules.ts";
import type { JobSaver } from "./job-saver.ts";
import { prepareDownload, preparePlanPlugins, preparePluginTask } from "./plugin-task-steps.ts";
import type { RunningJob } from "./running-job.ts";

interface WorkerStartDeps {
  readonly jobs: JobRepository;
  readonly pool: WorkerPool;
  readonly logger: Logger;
  readonly pluginTasks?: PluginTaskSupport;
}

/**
 * Starts the worker of a job just marked running: a plugin task's plugin and a plan's plugins are
 * prepared, and the steps done before (a resumed job) are handed over so they are skipped. A
 * download job runs `download` (its run, and the job with its operation as plan).
 */
async function startWorker(
  entry: RunningJob,
  deps: WorkerStartDeps,
  saver: JobSaver,
  onEvent: (event: WorkerEvent) => void,
  download?: { readonly run: DownloadRun; readonly planned: Job },
): Promise<Result<WorkerHandle, DomainError>> {
  if (entry.job.kind === "download") {
    if (download === undefined) {
      return err(domainError("INVALID_TRANSITION", "The download's run is gone", { jobId: entry.job.id }));
    }
    const prepared = await prepareDownload(download.planned, download.run, deps);
    if (!prepared.ok) return prepared;
    return deps.pool.start(
      { job: entry.job, completedSteps: NO_COMPLETED_STEPS, download: prepared.value },
      onEvent,
    );
  }
  const launch = await preparePluginTask(entry, deps, (next) => saver.save(next));
  if (!launch.ok) return launch;
  const planPlugins = await preparePlanPlugins(entry.job, deps);
  if (!planPlugins.ok) return planPlugins;
  return deps.pool.start(
    {
      job: entry.job,
      completedSteps: storedCompletedSteps(deps.jobs, entry.job.id),
      ...(launch.value === undefined ? {} : { pluginTask: launch.value }),
      ...(planPlugins.value === undefined ? {} : { planPlugins: planPlugins.value }),
    },
    onEvent,
  );
}

/** Hands an answer to a job waiting for input; the job runs again. */
export async function answerRunningJob(
  id: JobId,
  running: RunningJob | undefined,
  answer: JobAnswer,
  saver: JobSaver,
): Promise<Result<void, DomainError>> {
  if (running === undefined || running.job.status !== "waitingInput" || running.question === undefined) {
    const stored = await saver.load(id);
    if (!stored.ok) return stored;
    return err(
      domainError("INVALID_TRANSITION", "The job is not waiting for an answer", {
        jobId: id,
        status: stored.value.status,
      }),
    );
  }
  const problem = answerProblem(id, running.question, answer);
  if (problem !== undefined) return err(problem);
  const moved = await saver.transitionAndSave(running.job, "running");
  if (!moved.ok) return moved;
  running.job = moved.value;
  running.question = undefined;
  running.handle?.answer(answer);
  return ok();
}

/** What {@link launchJob} needs from the coordinator. */
export interface JobLaunch {
  readonly deps: WorkerStartDeps;
  readonly saver: JobSaver;
  readonly running: Map<JobId, RunningJob>;
  readonly onEvent: (event: WorkerEvent) => void;
  /** Hears a job that ended here (its worker could not start). */
  readonly ended: (job: Job) => void;
  /** A download's run and the job with its operation as plan; `undefined` for other jobs. */
  readonly download: (job: Job) => { readonly run: DownloadRun; readonly planned: Job } | undefined;
}

/**
 * Marks a queued job running and starts its worker (on the coordinator's chain). False when the
 * job could not be marked running and must stay queued; a worker that cannot start fails the job.
 */
export async function launchJob(
  job: Job,
  lane: Lane,
  roots: ReadonlySet<string>,
  launch: JobLaunch,
): Promise<boolean> {
  const moved = await launch.saver.transitionAndSave(job, "running");
  if (!moved.ok) return false;
  const entry: RunningJob = {
    job: moved.value,
    lane,
    roots,
    handle: undefined,
    question: undefined,
    result: undefined,
  };
  launch.running.set(job.id, entry);
  const started = await startWorker(
    entry,
    launch.deps,
    launch.saver,
    launch.onEvent,
    launch.download(entry.job),
  );
  if (!started.ok) {
    launch.running.delete(job.id);
    const failed = await launch.saver.settleAndRemember(entry.job, "failed", started.error);
    if (failed !== undefined) launch.ended(failed);
    return true;
  }
  entry.handle = started.value;
  return true;
}
