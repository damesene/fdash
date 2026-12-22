import { type DomainError, domainError, err, type JobId, ok, type Result } from "@fdash/domain";
import type { JobAnswer } from "../jobs.ts";
import type { PluginTaskSupport } from "../plugins/plugin-tasks.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { Logger } from "../ports/logger.ts";
import type { WorkerEvent, WorkerHandle, WorkerPool } from "../ports/worker-pool.ts";
import { answerProblem } from "./job-rules.ts";
import type { JobSaver } from "./job-saver.ts";
import { preparePlanPlugins, preparePluginTask } from "./plugin-task-steps.ts";
import type { RunningJob } from "./running-job.ts";

export interface WorkerStartDeps {
  readonly jobs: JobRepository;
  readonly pool: WorkerPool;
  readonly logger: Logger;
  readonly pluginTasks?: PluginTaskSupport;
}

/**
 * Starts the worker of a job just marked running: a plugin task's plugin and a plan's plugins are
 * prepared, and the steps done before (a resumed job) are handed over so they are skipped.
 */
export async function startWorker(
  entry: RunningJob,
  deps: WorkerStartDeps,
  saver: JobSaver,
  onEvent: (event: WorkerEvent) => void,
): Promise<Result<WorkerHandle, DomainError>> {
  const launch = await preparePluginTask(entry, deps, (next) => saver.save(next));
  if (!launch.ok) return launch;
  const planPlugins = await preparePlanPlugins(entry.job, deps);
  if (!planPlugins.ok) return planPlugins;
  const completed = await deps.jobs.completedStepRefs(entry.job.id);
  if (!completed.ok) return completed;
  return deps.pool.start(
    {
      job: entry.job,
      completedSteps: completed.value,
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
