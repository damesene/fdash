import type { FrameJob, JobDto } from "@fdash-app/contracts";

/**
 * A plugin's jobs as its pages see them (ADR-0045): its tasks, whoever started them, and the jobs of the plans
 * it proposed. Any other job is none of its business. A job waiting for Start is the user's, not the page's.
 */
export function frameJobs(jobs: readonly JobDto[], pluginId: string): readonly FrameJob[] {
  return jobs.flatMap((job) => frameJob(job, pluginId) ?? []);
}

function frameJob(job: JobDto, pluginId: string): FrameJob | undefined {
  if (job.status === "draft") return undefined;
  const state = {
    jobId: job.id,
    status: job.status,
    progress: job.progress,
    ...(job.error === undefined ? {} : { error: { code: job.error.code, message: job.error.message } }),
  };
  if (job.task?.pluginId === pluginId) {
    const planId = job.result?.planId;
    return {
      ...state,
      kind: "task",
      taskId: job.task.taskName,
      ...(planId === undefined ? {} : { planId }),
    };
  }
  const origin = job.plan?.origin;
  if (job.plan === undefined || origin?.kind !== "plugin" || origin.pluginId !== pluginId) return undefined;
  return { ...state, kind: "plan", planId: job.plan.id };
}

/** What a page was told of its plugin's jobs: it hears of each one once, and again when it changed. */
export class FrameJobs {
  readonly #post: (job: FrameJob) => void;
  readonly #told = new Map<string, string>();
  #jobs: readonly FrameJob[] = [];
  #started = false;

  constructor(post: (job: FrameJob) => void) {
    this.#post = post;
  }

  /** The page listens from now on. */
  start(): void {
    this.#started = true;
    this.#tell();
  }

  changed(jobs: readonly FrameJob[]): void {
    this.#jobs = jobs;
    this.#tell();
  }

  /**
   * The page has just learnt the id of a job it started: it is told the job's state again. A short task may have
   * ended before the page knew which one was its own.
   */
  known(jobId: string): void {
    this.#told.delete(jobId);
    this.#tell();
  }

  hasTask(jobId: string): boolean {
    return this.#jobs.some((job) => job.jobId === jobId && job.kind === "task");
  }

  #tell(): void {
    if (!this.#started) return;
    const ids = new Set(this.#jobs.map((job) => job.jobId));
    for (const id of this.#told.keys()) if (!ids.has(id)) this.#told.delete(id);
    for (const job of this.#jobs) {
      const state = JSON.stringify(job);
      if (this.#told.get(job.jobId) === state) continue;
      this.#told.set(job.jobId, state);
      this.#post(job);
    }
  }
}
