import type { FrameJob, JobDto } from "@fdash-app/contracts";
import { isFinished } from "../jobs/job-list.ts";
import type { FoundJob } from "./frame-calls.ts";

/**
 * A plugin's jobs as its pages see them (ADR-0045): its tasks, whoever started them, and the jobs of the plans
 * it proposed. Any other job is none of its business. A job waiting for Start is the user's, not the page's.
 */
export function frameJobs(jobs: readonly JobDto[], pluginId: string): readonly FrameJob[] {
  return jobs.flatMap((job) => frameJob(job, pluginId) ?? []);
}

/** One job as the pages of a plugin see it, `undefined` when it is none of their business. */
export function frameJob(job: JobDto, pluginId: string): FrameJob | undefined {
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

/** What a page hears of a job that ended while fdash was not listening, and that the core has forgotten since. */
const FORGOTTEN = { code: "NOT_FOUND", message: "fdash no longer knows how it ended" } as const;

/**
 * What a page was told of its plugin's jobs: it hears of each one once, and again when it changed. A job it was
 * last told is unfinished may be missing from a list: it ended while nobody listened (the computer slept) and was
 * removed since, or the list was asked for before the job started. So the core is asked for that job, with every
 * list that lacks it until its end is known.
 */
export class FrameJobs {
  readonly #post: (job: FrameJob) => void;
  readonly #find: (jobId: string) => Promise<FoundJob>;
  readonly #told = new Map<string, FrameJob>();
  /** The jobs the core is being asked for. */
  readonly #asked = new Set<string>();
  /** Counts the lists. */
  #lists = 0;
  #jobs: readonly FrameJob[] = [];
  #started = false;
  #closed = false;

  constructor(post: (job: FrameJob) => void, find: (jobId: string) => Promise<FoundJob>) {
    this.#post = post;
    this.#find = find;
  }

  /** The page listens from now on. */
  start(): void {
    this.#started = true;
    this.#tell();
  }

  /** The page is gone: it is told nothing more. */
  close(): void {
    this.#closed = true;
  }

  /** The list came again, changed or not. */
  changed(jobs: readonly FrameJob[]): void {
    this.#jobs = jobs;
    this.#lists += 1;
    this.#tell();
  }

  /**
   * The page has just learnt the id of a job it started: it is told the job's state again. A short task may have
   * ended before the page knew which one was its own.
   */
  known(jobId: string): void {
    if (this.#has(jobId)) this.#told.delete(jobId);
    this.#tell();
  }

  hasTask(jobId: string): boolean {
    return this.#jobs.some((job) => job.jobId === jobId && job.kind === "task");
  }

  #has(jobId: string): boolean {
    return this.#jobs.some((job) => job.jobId === jobId);
  }

  #tell(): void {
    if (!this.#started || this.#closed) return;
    const ids = new Set(this.#jobs.map((job) => job.jobId));
    for (const [id, last] of this.#told) {
      if (ids.has(id)) continue;
      if (isFinished(last)) this.#told.delete(id);
      else if (!this.#asked.has(id)) void this.#ask(last);
    }
    for (const job of this.#jobs) this.#tellOne(job);
  }

  #tellOne(job: FrameJob): void {
    if (JSON.stringify(this.#told.get(job.jobId)) === JSON.stringify(job)) return;
    this.#told.set(job.jobId, job);
    this.#post(job);
  }

  async #ask(last: FrameJob): Promise<void> {
    const { jobId } = last;
    const list = this.#lists;
    this.#asked.add(jobId);
    const found = await this.#find(jobId);
    this.#asked.delete(jobId);
    // Listed again meanwhile: its events say how it is.
    if (this.#closed || this.#has(jobId)) return;
    if (found === "unknown") {
      // Nothing follows from that; the next list may have come already.
      if (list !== this.#lists) this.#tell();
      return;
    }
    this.#tellOne(found === "gone" ? { ...last, status: "failed", error: FORGOTTEN } : found);
  }
}
