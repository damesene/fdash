import {
  canTransition,
  type DomainError,
  domainError,
  err,
  type Job,
  type JobId,
  type JobStatus,
  ok,
  operationSources,
  operationWrites,
  type Result,
  transitionJob,
} from "@fdash/domain";
import type { JobAnswer, JobQuestion } from "../jobs.ts";
import type { Clock } from "../ports/clock.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { JobScheduler } from "../ports/job-scheduler.ts";
import type { Logger } from "../ports/logger.ts";
import type { WorkerEvent, WorkerHandle, WorkerPool } from "../ports/worker-pool.ts";

export interface JobCoordinatorLimits {
  /** Jobs running at once in the normal lane (brief 7.2, default 4). */
  readonly maxConcurrent: number;
  /** Normal-lane jobs touching the same root at once (default 2). */
  readonly maxConcurrentPerRoot: number;
  /** Extra slots for small plans, so they never wait behind a large copy (default 2). */
  readonly fastLaneSlots: number;
}

export interface JobCoordinatorDeps {
  readonly jobs: JobRepository;
  readonly pool: WorkerPool;
  readonly events: EventPublisher;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly limits: JobCoordinatorLimits;
}

/** A plan with at most this many operations, all of them metadata only, takes the fast lane. */
export const FAST_LANE_MAX_OPERATIONS = 20;

type Lane = "fast" | "normal";

interface Running {
  job: Job;
  readonly lane: Lane;
  readonly roots: ReadonlySet<string>;
  handle: WorkerHandle | undefined;
  question: JobQuestion | undefined;
  result: Extract<WorkerEvent, { type: "result" }> | undefined;
}

/**
 * Schedules and supervises jobs (brief 7.2, ADR-0007): two FIFO lanes, global and per-root limits,
 * every status change through the domain state machine, saved before it is published. Worker
 * processes are reached only through the `WorkerPool` port; this class never touches processes.
 *
 * All state changes run one after another on an internal chain, so worker events, user requests
 * and saves never interleave.
 */
export class JobCoordinator implements JobScheduler {
  readonly #deps: JobCoordinatorDeps;
  readonly #queued: Job[] = [];
  readonly #running = new Map<JobId, Running>();
  #chain: Promise<unknown> = Promise.resolve();

  constructor(deps: JobCoordinatorDeps) {
    this.#deps = deps;
  }

  /**
   * Startup recovery (brief 7.4): jobs left active by a previous run become `interrupted`, their
   * leftover workers and partial files are cleaned up, and queued jobs are queued again in the
   * order they were created.
   */
  start(): Promise<Result<void, DomainError>> {
    return this.#serial(async () => {
      const active = await this.#deps.jobs.list({
        owner: "all",
        statuses: ["running", "cancelling", "waitingInput"],
      });
      if (!active.ok) return active;
      const interrupted: Job[] = [];
      for (const job of active.value) {
        const next = settle(job, "interrupted", this.#deps.clock.now());
        if (!next.ok) {
          this.#deps.logger.error("Cannot mark a job interrupted", { jobId: job.id, error: next.error });
          continue;
        }
        const saved = await this.#save(next.value);
        if (saved.ok) interrupted.push(next.value);
      }
      await this.#deps.pool.cleanupOrphans(interrupted);
      const queued = await this.#deps.jobs.list({ owner: "all", statuses: ["queued"] });
      if (!queued.ok) return queued;
      this.#queued.push(...[...queued.value].sort((a, b) => a.createdAt - b.createdAt));
      await this.#pump();
      return ok();
    });
  }

  submit(job: Job): Promise<Result<void, DomainError>> {
    return this.#serial(async () => {
      if (job.status !== "queued") {
        return err(
          domainError("INVALID_TRANSITION", `Only a queued job can be submitted, not '${job.status}'`, {
            jobId: job.id,
          }),
        );
      }
      if (this.#running.has(job.id) || this.#queued.some((queued) => queued.id === job.id)) return ok();
      this.#queued.push(job);
      await this.#pump();
      return ok();
    });
  }

  cancel(id: JobId): Promise<Result<void, DomainError>> {
    return this.#serial(async () => {
      const at = this.#queued.findIndex((job) => job.id === id);
      const queuedJob = this.#queued[at];
      if (queuedJob !== undefined) {
        this.#queued.splice(at, 1);
        const cancelled = await this.#transitionAndSave(queuedJob, "cancelled");
        return cancelled.ok ? ok() : cancelled;
      }
      const running = this.#running.get(id);
      if (running !== undefined) {
        if (running.job.status === "cancelling") return ok();
        const moved = await this.#transitionAndSave(running.job, "cancelling");
        if (!moved.ok) return moved;
        running.job = moved.value;
        running.question = undefined;
        running.handle?.cancel("user");
        return ok();
      }
      // Not in memory: a draft or an interrupted job is discarded; anything else is refused.
      const stored = await this.#deps.jobs.get(id);
      if (!stored.ok) return stored;
      const result = await this.#transitionAndSave(stored.value, "cancelled");
      return result.ok ? ok() : result;
    });
  }

  answer(id: JobId, answer: JobAnswer): Promise<Result<void, DomainError>> {
    return this.#serial(async () => {
      const running = this.#running.get(id);
      if (running === undefined || running.job.status !== "waitingInput" || running.question === undefined) {
        const stored = await this.#deps.jobs.get(id);
        if (!stored.ok) return stored;
        return err(
          domainError("INVALID_TRANSITION", "The job is not waiting for an answer", {
            jobId: id,
            status: stored.value.status,
          }),
        );
      }
      if (running.question.questionId !== answer.questionId) {
        return err(
          domainError("VALIDATION_ERROR", "The answer is for another question", {
            jobId: id,
            questionId: answer.questionId,
          }),
        );
      }
      const moved = await this.#transitionAndSave(running.job, "running");
      if (!moved.ok) return moved;
      running.job = moved.value;
      running.question = undefined;
      running.handle?.answer(answer);
      return ok();
    });
  }

  /** The question a job waits on, for clients that connect while it waits. */
  pendingQuestion(id: JobId): JobQuestion | undefined {
    return this.#running.get(id)?.question;
  }

  /** The live state of a running job (progress is kept in memory between saves). */
  liveJob(id: JobId): Job | undefined {
    return this.#running.get(id)?.job;
  }

  /** Resolves once every request and worker event received so far is handled (for tests). */
  idle(): Promise<void> {
    return this.#serial(async () => undefined);
  }

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#chain.then(work, work);
    this.#chain = next.catch((error: unknown) => {
      this.#deps.logger.error("Job coordinator step failed", { error: String(error) });
    });
    return next;
  }

  /** Starts queued jobs while their lane and roots have room. */
  async #pump(): Promise<void> {
    const { maxConcurrent, maxConcurrentPerRoot, fastLaneSlots } = this.#deps.limits;
    for (let index = 0; index < this.#queued.length; ) {
      const job = this.#queued[index];
      if (job === undefined) break;
      const lane = laneOf(job);
      const roots = rootsOf(job);
      const inLane = [...this.#running.values()].filter((running) => running.lane === lane);
      const fits =
        lane === "fast"
          ? inLane.length < fastLaneSlots
          : inLane.length < maxConcurrent &&
            [...roots].every(
              (root) => inLane.filter((running) => running.roots.has(root)).length < maxConcurrentPerRoot,
            );
      if (!fits) {
        index += 1;
        continue;
      }
      this.#queued.splice(index, 1);
      await this.#launch(job, lane, roots);
    }
  }

  async #launch(job: Job, lane: Lane, roots: ReadonlySet<string>): Promise<void> {
    const moved = await this.#transitionAndSave(job, "running");
    if (!moved.ok) return;
    const completed = await this.#deps.jobs.completedStepRefs(job.id);
    const entry: Running = {
      job: moved.value,
      lane,
      roots,
      handle: undefined,
      question: undefined,
      result: undefined,
    };
    this.#running.set(job.id, entry);
    const started = completed.ok
      ? this.#deps.pool.start({ job: moved.value, completedSteps: completed.value }, (event) => {
          void this.#serial(() => this.#onWorkerEvent(job.id, event));
        })
      : completed;
    if (!started.ok) {
      this.#running.delete(job.id);
      await this.#transitionAndSave(entry.job, "failed", started.error);
      return;
    }
    entry.handle = started.value;
  }

  async #onWorkerEvent(id: JobId, event: WorkerEvent): Promise<void> {
    const running = this.#running.get(id);
    if (running === undefined) return;
    const { job } = running;
    switch (event.type) {
      case "progress":
        running.job = { ...job, progress: event.progress };
        this.#deps.events.publish({
          type: "job.progress",
          jobId: id,
          ownerId: job.ownerId,
          progress: event.progress,
        });
        return;
      case "stepStarted":
        return;
      case "stepsDone": {
        const saved = await this.#deps.jobs.saveSteps(id, event.steps);
        if (!saved.ok) this.#deps.logger.error("Cannot record job steps", { jobId: id, error: saved.error });
        return;
      }
      case "log": {
        const saved = await this.#deps.jobs.appendLogs(id, [event.entry]);
        if (!saved.ok) this.#deps.logger.warn("Cannot record a job log line", { jobId: id });
        return;
      }
      case "question": {
        if (job.status !== "running") return;
        const moved = await this.#transitionAndSave(job, "waitingInput");
        if (!moved.ok) return;
        running.job = moved.value;
        running.question = event.question;
        this.#deps.events.publish({
          type: "job.question",
          jobId: id,
          ownerId: job.ownerId,
          question: event.question,
        });
        return;
      }
      case "result":
        running.result = event;
        return;
      case "exited":
        this.#running.delete(id);
        await this.#finish(running, event);
        await this.#pump();
        return;
    }
  }

  async #finish(running: Running, exit: Extract<WorkerEvent, { type: "exited" }>): Promise<void> {
    const { job, result } = running;
    const finished: Job = result?.result === undefined ? job : { ...job, result: result.result };
    let to: JobStatus;
    let error: DomainError | undefined;
    if (result !== undefined) {
      if (result.status === "succeeded") {
        // A job that finished before its cancel took effect counts as cancelled (decisions log).
        to = job.status === "cancelling" ? "cancelled" : "succeeded";
      } else if (result.status === "cancelled") {
        to = job.status === "cancelling" ? "cancelled" : "failed";
        if (to === "failed") error = domainError("CANCELLED", "The worker stopped without a cancel request");
      } else {
        to = "failed";
        error =
          result.error ?? domainError("WORKER_CRASHED", "The worker reported a failure without a reason");
      }
    } else if (exit.reason === "killedAfterCancel" && job.status === "cancelling") {
      to = "cancelled";
    } else {
      to = "failed";
      error = exitError(exit);
    }
    await this.#transitionAndSave(finished, to, error);
  }

  async #transitionAndSave(job: Job, to: JobStatus, error?: DomainError): Promise<Result<Job, DomainError>> {
    const next = settle(job, to, this.#deps.clock.now(), error);
    if (!next.ok) return next;
    const saved = await this.#save(next.value);
    return saved.ok ? next : saved;
  }

  async #save(job: Job): Promise<Result<void, DomainError>> {
    const saved = await this.#deps.jobs.save(job);
    if (!saved.ok) {
      this.#deps.logger.error("Cannot save a job", { jobId: job.id, error: saved.error });
      return saved;
    }
    this.#deps.events.publish({ type: "job.updated", job });
    return ok();
  }
}

/**
 * A transition through the domain state machine. A job waiting for input whose worker ends passes
 * through `running`, the only status from which it may finish (brief 5.4 table).
 */
function settle(job: Job, to: JobStatus, now: number, error?: DomainError): Result<Job, DomainError> {
  const options = error === undefined ? { now } : { now, error };
  if (job.status === "waitingInput" && !canTransition("waitingInput", to) && canTransition("running", to)) {
    const resumed = transitionJob(job, "running", { now });
    return resumed.ok ? transitionJob(resumed.value, to, options) : resumed;
  }
  return transitionJob(job, to, options);
}

function exitError(exit: Extract<WorkerEvent, { type: "exited" }>): DomainError {
  const details = { exitCode: exit.exitCode, signal: exit.signal };
  switch (exit.reason) {
    case "unresponsive":
      return domainError("WORKER_UNRESPONSIVE", "The worker stopped responding and was killed", details);
    case "protocolError":
      return domainError("PROTOCOL_ERROR", "The worker sent an invalid message and was killed", details);
    case "killedAfterCancel":
    case "crashed":
    case "completed":
      return domainError("WORKER_CRASHED", "The worker ended without a result", details);
  }
}

/** Small metadata-only plans take the fast lane (brief 7.2). */
export function laneOf(job: Job): Lane {
  const operations = job.plan?.operations;
  if (operations === undefined || operations.length === 0 || operations.length > FAST_LANE_MAX_OPERATIONS) {
    return "normal";
  }
  return operations.every((operation) => ["mkdir", "rename", "writeFile"].includes(operation.type))
    ? "fast"
    : "normal";
}

/** Configured roots a job reads or writes (mounted paths count for their configured root). */
function rootsOf(job: Job): ReadonlySet<string> {
  const roots = new Set<string>();
  for (const operation of job.plan?.operations ?? []) {
    for (const path of [...operationSources(operation), ...operationWrites(operation)])
      roots.add(path.rootId);
  }
  return roots;
}
