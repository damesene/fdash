import {
  type DomainError,
  domainError,
  err,
  type IntendedStep,
  isActive,
  type Job,
  type JobId,
  ok,
  type Plan,
  type Result,
} from "@fdash-app/domain";
import type { CoreEvent } from "../events.ts";
import type { JobAnswer } from "../jobs.ts";
import type { PluginTaskSupport } from "../plugins/plugin-tasks.ts";
import type { Clock } from "../ports/clock.ts";
import type { DownloadScheduler } from "../ports/download-scheduler.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { JobScheduler, LiveJob } from "../ports/job-scheduler.ts";
import type { Logger } from "../ports/logger.ts";
import type { UploadScheduler } from "../ports/upload-scheduler.ts";
import type { WorkerEvent, WorkerPool } from "../ports/worker-pool.ts";
import type { RestartJobs } from "../restart-coordinator.ts";
import { DownloadJobs } from "./download-jobs.ts";
import { JobDrafts } from "./job-drafts.ts";
import { recoverJobs } from "./job-recovery.ts";
import { hasRoom, type Lane, laneOf, rootsOf } from "./job-rules.ts";
import { JobSaver } from "./job-saver.ts";
import { cancelInMemory, interruptAll, type JobsInMemory } from "./job-stops.ts";
import { RestartHold } from "./restart-hold.ts";
import { applyWorkerEvent, finishRunningJob, type RunningJob } from "./running-job.ts";
import { UploadJobs } from "./upload-jobs.ts";
import { answerRunningJob, launchJob } from "./worker-start.ts";

export interface JobCoordinatorLimits {
  /** Jobs running at once in the normal lane (brief 7.2, default 4). */
  readonly maxConcurrent: number;
  /** Normal-lane jobs touching the same root at once (default 2). */
  readonly maxConcurrentPerRoot: number;
  /**
   * Extra slots for small plans, so they never wait behind a large copy (default 2). `0` turns the
   * fast lane off: small plans then queue in the normal lane like any other job.
   */
  readonly fastLaneSlots: number;
}

export interface JobCoordinatorDeps {
  readonly jobs: JobRepository;
  readonly pool: WorkerPool;
  readonly events: EventPublisher;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly limits: JobCoordinatorLimits;
  /** Runs `pluginTask` jobs (M5); without it they fail as unsupported. */
  readonly pluginTasks?: PluginTaskSupport;
}

/**
 * Schedules and supervises jobs (brief 7.2, ADR-0007): two FIFO lanes, global and per-root limits,
 * every status change through the domain state machine, saved before it is published. Worker
 * processes are reached only through the `WorkerPool` port; this class never touches processes.
 *
 * All state changes, including submission, resume and removal, run one after another on an
 * internal chain, so worker events, user requests and saves never interleave.
 *
 * States are saved and published through {@link JobSaver}. When saving a job that leaves memory
 * fails (it finished, or was found interrupted at startup), the new state is kept there as unsaved:
 * `live` reports it and later requests start from it.
 */
export class JobCoordinator implements JobScheduler, RestartJobs {
  readonly #deps: JobCoordinatorDeps;
  readonly #queued: Job[] = [];
  readonly #running = new Map<JobId, RunningJob>();
  readonly #inMemory: JobsInMemory = { queued: this.#queued, running: this.#running };
  readonly #saver: JobSaver;
  readonly #drafts: JobDrafts;
  readonly #uploads: UploadJobs;
  readonly #downloads: DownloadJobs;
  #chain: Promise<unknown> = Promise.resolve();
  /** A restart is scheduled or in progress: queued jobs wait (brief 8.4). */
  readonly #hold = new RestartHold();

  constructor(deps: JobCoordinatorDeps) {
    // Queued jobs published while held carry the hold, so clients show "Waiting for restart".
    const events = { publish: (event: CoreEvent) => deps.events.publish(this.#hold.mark(event)) };
    const held = { ...deps, events };
    this.#deps = held;
    this.#saver = new JobSaver(held);
    this.#drafts = new JobDrafts(held, this.#saver, {
      current: (id) => this.#current(id),
      enqueue: async (job) => {
        this.#queued.push(job);
        await this.#pump();
      },
    });
    this.#uploads = new UploadJobs(
      held,
      this.#saver,
      (work) => this.#serial(work),
      () => this.#hold.held,
    );
    this.#downloads = new DownloadJobs(deps.clock, this.#saver, (work) => this.#serial(work), {
      enqueue: async (job) => {
        this.#queued.push(job);
        await this.#pump();
      },
      cancel: (id) => this.cancel(id),
      held: () => this.#hold.held,
    });
  }

  /** Upload jobs (ADR-0029): their states, on this coordinator's chain, without a worker. */
  get uploads(): UploadScheduler {
    return this.#uploads;
  }

  /** Download jobs (ADR-0033): unclaimed until their browser fetches them, then run in a worker. */
  get downloads(): DownloadScheduler {
    return this.#downloads;
  }

  /** Startup recovery (brief 7.4, {@link recoverJobs}), then the recovered queue is started. */
  start(): Promise<Result<void, DomainError>> {
    return this.#serial(async () => {
      const runnable = await recoverJobs(this.#deps, this.#saver);
      if (!runnable.ok) return runnable;
      this.#queued.push(...runnable.value);
      await this.#pump();
      return ok();
    });
  }

  /**
   * Saves a new `queued` job and queues it, or returns the job already stored under its id (plan
   * submission is idempotent by plan id, G38). The check and the insert run on the chain, so two
   * submissions of one plan never both save.
   */
  submit(job: Job): Promise<Result<Job, DomainError>> {
    return this.#serial(async () => {
      const current = this.#current(job.id);
      if (current !== undefined) return ok(current);
      const stored = await this.#deps.jobs.get(job.id);
      if (stored.ok) return stored;
      if (stored.error.code !== "NOT_FOUND") return stored;
      if (job.status !== "queued") {
        return err(
          domainError("INVALID_TRANSITION", `Only a queued job can be submitted, not '${job.status}'`, {
            jobId: job.id,
          }),
        );
      }
      const saved = await this.#saver.save(job);
      if (!saved.ok) return saved;
      this.#queued.push(job);
      await this.#pump();
      return ok(this.#current(job.id) ?? job);
    });
  }

  createDraft(job: Job): Promise<Result<Job, DomainError>> {
    return this.#serial(() => this.#drafts.create(job));
  }

  updateDraft(
    id: JobId,
    change: (draft: Job) => Result<Job, DomainError>,
  ): Promise<Result<Job, DomainError>> {
    return this.#serial(() => this.#drafts.update(id, change));
  }

  consumeDraft(basedOn: Job, plan: Plan): Promise<Result<Job, DomainError>> {
    return this.#serial(() => this.#drafts.consume(basedOn, plan));
  }

  resume(id: JobId): Promise<Result<Job, DomainError>> {
    return this.#serial(async () => {
      const current = this.#current(id);
      const job = current === undefined ? await this.#saver.load(id) : ok(current);
      if (!job.ok) return job;
      const queued = await this.#saver.transitionAndSave(job.value, "queued");
      if (!queued.ok) return queued;
      this.#queued.push(queued.value);
      await this.#pump();
      return ok(this.#current(id) ?? queued.value);
    });
  }

  retry(failedId: JobId, retry: Job, carried: readonly IntendedStep[]): Promise<Result<Job, DomainError>> {
    return this.#serial(() => this.#drafts.retry(failedId, retry, carried));
  }

  discard(id: JobId): Promise<Result<void, DomainError>> {
    return this.#serial(async () => {
      const current = this.#current(id);
      const job = current === undefined ? await this.#saver.load(id) : ok(current);
      if (!job.ok) return job;
      const { status, ownerId } = job.value;
      if (isActive(status) || status === "queued") {
        return err(
          domainError("INVALID_TRANSITION", "Cancel the job before removing it", { jobId: id, status }),
        );
      }
      const deleted = await this.#deps.jobs.delete(id);
      if (!deleted.ok) return deleted;
      this.#saver.forget(id);
      this.#deps.events.publish({ type: "job.removed", jobId: id, ownerId });
      return ok();
    });
  }

  expireDrafts(createdBefore: number): Promise<Result<number, DomainError>> {
    return this.#serial(() => this.#drafts.expire(createdBefore));
  }

  cancel(id: JobId): Promise<Result<void, DomainError>> {
    return this.#serial(async () => {
      const upload = await this.#uploads.cancelOnChain(id);
      if (upload !== undefined) return upload;
      const download = await this.#downloads.cancelOnChain(id);
      if (download !== undefined) return download;
      const inMemory = await cancelInMemory(id, this.#inMemory, this.#saver, (job) => this.#ended(job));
      if (inMemory !== undefined) return inMemory;
      // Not in memory: a draft or an interrupted job is discarded; anything else is refused.
      const stored = await this.#saver.load(id);
      if (!stored.ok) return stored;
      const result = await this.#saver.transitionAndSave(stored.value, "cancelled");
      return result.ok ? ok() : result;
    });
  }

  answer(id: JobId, answer: JobAnswer): Promise<Result<void, DomainError>> {
    return this.#serial(() => answerRunningJob(id, this.#running.get(id), answer, this.#saver));
  }

  holdQueued(held: boolean): Promise<void> {
    return this.#serial(async () => {
      if (!this.#hold.set(held)) return;
      for (const job of this.#queued) this.#deps.events.publish({ type: "job.updated", job });
      if (!held) await this.#pump();
    });
  }

  interruptRunning(): Promise<void> {
    return this.#serial(async () => {
      for (const job of await interruptAll(this.#inMemory, this.#saver, this.#deps)) this.#ended(job);
    });
  }

  runningJobs(): number {
    return this.#running.size + this.#uploads.activeCount();
  }

  onRunningJobsChanged(listener: (count: number) => void): void {
    this.#hold.onCountChanged(listener);
  }

  live(id: JobId): LiveJob | undefined {
    const running = this.#running.get(id);
    if (running === undefined) {
      const held = this.#hold.live(this.#queued, id);
      if (held !== undefined) return held;
      const current = this.#uploads.current(id) ?? this.#downloads.current(id) ?? this.#saver.unsaved(id);
      return current === undefined ? undefined : { job: current };
    }
    return running.question === undefined
      ? { job: running.job }
      : { job: running.job, question: running.question };
  }

  /** Resolves once every request and worker event received so far is handled (for tests). */
  idle(): Promise<void> {
    return this.#serial(async () => undefined);
  }

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const step = async () => {
      try {
        return await work();
      } finally {
        this.#hold.report(this.runningJobs());
      }
    };
    const next = this.#chain.then(step, step);
    this.#chain = next.catch((error: unknown) => {
      this.#deps.logger.error("Job coordinator step failed", { error: String(error) });
    });
    return next;
  }

  /** The job as this coordinator holds it in memory (queued, running or unsaved), if it does. */
  #current(id: JobId): Job | undefined {
    return (
      this.#running.get(id)?.job ??
      this.#queued.find((job) => job.id === id) ??
      this.#uploads.current(id) ??
      this.#downloads.current(id) ??
      this.#saver.unsaved(id)
    );
  }

  /** Starts queued jobs while their lane and roots have room, unless a restart holds them. */
  async #pump(): Promise<void> {
    if (this.#hold.held) return;
    for (let index = 0; index < this.#queued.length; ) {
      const job = this.#queued[index];
      if (job === undefined) break;
      // A download's lane and roots follow from what it runs (its plugin operation).
      const planned = this.#downloads.planned(job);
      // Without fast-lane slots, small plans share the normal lane instead of waiting forever.
      const lane = this.#deps.limits.fastLaneSlots > 0 ? laneOf(planned) : "normal";
      const roots = rootsOf(planned);
      const fits = hasRoom(lane, roots, this.#running.values(), this.#deps.limits);
      if (!fits) {
        index += 1;
        continue;
      }
      this.#queued.splice(index, 1);
      if (!(await this.#launch(job, lane, roots))) {
        // Its `running` status could not be saved: it stays queued, in memory and in the store,
        // and is tried again on the next change (a submission, a finished job).
        this.#queued.splice(index, 0, job);
        index += 1;
      }
    }
  }

  /** False when the job could not be marked running and must stay queued. */
  #launch(job: Job, lane: Lane, roots: ReadonlySet<string>): Promise<boolean> {
    const run = this.#downloads.run(job.id);
    return launchJob(job, lane, roots, {
      deps: this.#deps,
      saver: this.#saver,
      running: this.#running,
      onEvent: (event) => {
        // A job being stopped for a restart holds the chain: its last steps are kept for it.
        const lastSteps = this.#running.get(job.id)?.lastSteps;
        if (lastSteps === undefined) void this.#serial(() => this.#onWorkerEvent(job.id, event));
        else if (event.type === "stepsDone") lastSteps.push(...event.steps);
      },
      ended: (ended) => this.#ended(ended),
      download: (planned) =>
        run === undefined ? undefined : { run, planned: this.#downloads.planned(planned) },
    });
  }

  async #onWorkerEvent(id: JobId, event: WorkerEvent): Promise<void> {
    const running = this.#running.get(id);
    if (running === undefined) return;
    if (event.type === "download") {
      this.#downloads.offer(id, event.stream);
      return;
    }
    if (event.type !== "exited") {
      await applyWorkerEvent(running, event, this.#deps, this.#saver);
      return;
    }
    this.#running.delete(id);
    const finished = await finishRunningJob(running, event, this.#deps, this.#saver);
    if (finished !== undefined) this.#ended(finished);
    await this.#pump();
  }

  /** A job ended: a download's file that has not come never will (ADR-0033). */
  #ended(job: Job): void {
    if (job.kind === "download") this.#downloads.ended(job);
  }
}
