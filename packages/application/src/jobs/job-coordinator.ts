import {
  consumeCutDraft,
  type DomainError,
  domainError,
  err,
  isActive,
  type Job,
  type JobId,
  type JobStatus,
  ok,
  type Plan,
  type Result,
  transitionJob,
} from "@fdash/domain";
import type { JobAnswer, JobQuestion } from "../jobs.ts";
import type { Clock } from "../ports/clock.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { JobScheduler, LiveJob } from "../ports/job-scheduler.ts";
import type { Logger } from "../ports/logger.ts";
import type { WorkerEvent, WorkerHandle, WorkerPool } from "../ports/worker-pool.ts";
import { cannotRunReason, exitError, type Lane, laneOf, rootsOf, settle } from "./job-rules.ts";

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
}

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
 * All state changes, including submission, resume and removal, run one after another on an
 * internal chain, so worker events, user requests and saves never interleave.
 *
 * When saving a job that leaves memory fails (it finished, or was found interrupted at startup), the
 * new state is kept in `#unsaved`: `live` reports it and later requests start from it, so the job
 * is never stuck in a stored status that no longer holds. The next successful save clears it.
 */
export class JobCoordinator implements JobScheduler {
  readonly #deps: JobCoordinatorDeps;
  readonly #queued: Job[] = [];
  readonly #running = new Map<JobId, Running>();
  readonly #unsaved = new Map<JobId, Job>();
  #chain: Promise<unknown> = Promise.resolve();

  constructor(deps: JobCoordinatorDeps) {
    this.#deps = deps;
  }

  /**
   * Startup recovery (brief 7.4): jobs left active by a previous run become `interrupted`, their
   * leftover workers and partial files are cleaned up, and queued jobs are queued again in the
   * order they were created. A queued job that cannot run (its stored plan is unreadable or in an
   * older step format) fails with the reason instead of being started.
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
        const next = await this.#settleAndRemember(job, "interrupted");
        if (next !== undefined) interrupted.push(next);
      }
      await this.#deps.pool.cleanupOrphans(interrupted);
      const queued = await this.#deps.jobs.list({ owner: "all", statuses: ["queued"] });
      if (!queued.ok) return queued;
      for (const job of [...queued.value].sort((a, b) => a.createdAt - b.createdAt)) {
        const reason = cannotRunReason(job);
        if (reason === undefined) {
          this.#queued.push(job);
          continue;
        }
        const started = transitionJob(job, "running", { now: this.#deps.clock.now() });
        if (!started.ok) continue;
        await this.#settleAndRemember(
          started.value,
          "failed",
          domainError("UNSUPPORTED", `This job cannot run: ${reason}`, {
            jobId: job.id,
            reason: "notResumable",
          }),
        );
      }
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
      const saved = await this.#save(job);
      if (!saved.ok) return saved;
      this.#queued.push(job);
      await this.#pump();
      return ok(this.#current(job.id) ?? job);
    });
  }

  createDraft(job: Job): Promise<Result<Job, DomainError>> {
    return this.#serial(async () => {
      if (job.status !== "draft" || job.draft === undefined) {
        return err(
          domainError("INVALID_TRANSITION", `Only a draft can be created, not '${job.status}'`, {
            jobId: job.id,
          }),
        );
      }
      const stored = await this.#load(job.id);
      if (stored.ok || this.#current(job.id) !== undefined) {
        return err(domainError("CONFLICT", "A job with this id exists", { jobId: job.id }));
      }
      if (stored.error.code !== "NOT_FOUND") return stored;
      const saved = await this.#save(job);
      return saved.ok ? ok(job) : saved;
    });
  }

  updateDraft(
    id: JobId,
    change: (draft: Job) => Result<Job, DomainError>,
  ): Promise<Result<Job, DomainError>> {
    return this.#serial(async () => {
      const draft = await this.#loadDraft(id);
      if (!draft.ok) return draft;
      const changed = change(draft.value);
      if (!changed.ok) return changed;
      const next = changed.value;
      if (next.id !== id || next.status !== "draft" || next.draft === undefined) {
        return err(domainError("INVALID_TRANSITION", "A draft change must keep a draft", { jobId: id }));
      }
      const saved = await this.#save(next);
      return saved.ok ? ok(next) : saved;
    });
  }

  consumeDraft(basedOn: Job, plan: Plan): Promise<Result<Job, DomainError>> {
    return this.#serial(async () => {
      const draft = await this.#loadDraft(basedOn.id);
      if (!draft.ok) return draft;
      if (!sameSources(draft.value, basedOn)) {
        return err(
          domainError("CONFLICT", "The clipboard changed meanwhile; paste again", { jobId: basedOn.id }),
        );
      }
      const queued = consumeCutDraft(draft.value, plan, this.#deps.clock.now());
      if (!queued.ok) return queued;
      const saved = await this.#save(queued.value);
      if (!saved.ok) return saved;
      this.#queued.push(queued.value);
      await this.#pump();
      return ok(this.#current(basedOn.id) ?? queued.value);
    });
  }

  resume(id: JobId): Promise<Result<Job, DomainError>> {
    return this.#serial(async () => {
      const current = this.#current(id);
      const job = current === undefined ? await this.#load(id) : ok(current);
      if (!job.ok) return job;
      const queued = await this.#transitionAndSave(job.value, "queued");
      if (!queued.ok) return queued;
      this.#queued.push(queued.value);
      await this.#pump();
      return ok(this.#current(id) ?? queued.value);
    });
  }

  discard(id: JobId): Promise<Result<void, DomainError>> {
    return this.#serial(async () => {
      const current = this.#current(id);
      const job = current === undefined ? await this.#load(id) : ok(current);
      if (!job.ok) return job;
      const { status, ownerId } = job.value;
      if (isActive(status) || status === "queued") {
        return err(
          domainError("INVALID_TRANSITION", "Cancel the job before removing it", { jobId: id, status }),
        );
      }
      const deleted = await this.#deps.jobs.delete(id);
      if (!deleted.ok) return deleted;
      this.#unsaved.delete(id);
      this.#deps.events.publish({ type: "job.removed", jobId: id, ownerId });
      return ok();
    });
  }

  expireDrafts(createdBefore: number): Promise<Result<number, DomainError>> {
    return this.#serial(async () => {
      const drafts = await this.#deps.jobs.list({ owner: "all", statuses: ["draft"] });
      if (!drafts.ok) return drafts;
      let removed = 0;
      for (const { id, ownerId, createdAt } of drafts.value) {
        if (createdAt >= createdBefore) continue;
        const deleted = await this.#deps.jobs.delete(id);
        if (!deleted.ok) {
          // Gone already is fine; anything else is reported and tried again on the next run.
          if (deleted.error.code !== "NOT_FOUND") return deleted;
          continue;
        }
        removed += 1;
        this.#deps.events.publish({ type: "job.removed", jobId: id, ownerId });
      }
      return ok(removed);
    });
  }

  cancel(id: JobId): Promise<Result<void, DomainError>> {
    return this.#serial(async () => {
      const at = this.#queued.findIndex((job) => job.id === id);
      const queuedJob = this.#queued[at];
      if (queuedJob !== undefined) {
        const cancelled = await this.#transitionAndSave(queuedJob, "cancelled");
        if (!cancelled.ok) return cancelled;
        this.#queued.splice(at, 1);
        return ok();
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
      const stored = await this.#load(id);
      if (!stored.ok) return stored;
      const result = await this.#transitionAndSave(stored.value, "cancelled");
      return result.ok ? ok() : result;
    });
  }

  answer(id: JobId, answer: JobAnswer): Promise<Result<void, DomainError>> {
    return this.#serial(async () => {
      const running = this.#running.get(id);
      if (running === undefined || running.job.status !== "waitingInput" || running.question === undefined) {
        const stored = await this.#load(id);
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

  live(id: JobId): LiveJob | undefined {
    const running = this.#running.get(id);
    if (running === undefined) {
      const unsaved = this.#unsaved.get(id);
      return unsaved === undefined ? undefined : { job: unsaved };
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
    const next = this.#chain.then(work, work);
    this.#chain = next.catch((error: unknown) => {
      this.#deps.logger.error("Job coordinator step failed", { error: String(error) });
    });
    return next;
  }

  /** The job as this coordinator holds it in memory (queued, running or unsaved), if it does. */
  #current(id: JobId): Job | undefined {
    return this.#running.get(id)?.job ?? this.#queued.find((job) => job.id === id) ?? this.#unsaved.get(id);
  }

  /** The latest state of a job this coordinator does not run: an unsaved state wins over the store. */
  async #load(id: JobId): Promise<Result<Job, DomainError>> {
    const unsaved = this.#unsaved.get(id);
    return unsaved === undefined ? this.#deps.jobs.get(id) : ok(unsaved);
  }

  /** A stored draft; `INVALID_TRANSITION` when the job is something else (a pasted cut draft). */
  async #loadDraft(id: JobId): Promise<Result<Job, DomainError>> {
    const current = this.#current(id);
    const job = current === undefined ? await this.#load(id) : ok(current);
    if (!job.ok) return job;
    if (job.value.status !== "draft" || job.value.draft === undefined) {
      return err(
        domainError("INVALID_TRANSITION", "The job is not a clipboard draft (any more)", {
          jobId: id,
          status: job.value.status,
        }),
      );
    }
    return job;
  }

  /** Starts queued jobs while their lane and roots have room. */
  async #pump(): Promise<void> {
    const { maxConcurrent, maxConcurrentPerRoot, fastLaneSlots } = this.#deps.limits;
    for (let index = 0; index < this.#queued.length; ) {
      const job = this.#queued[index];
      if (job === undefined) break;
      // Without fast-lane slots, small plans share the normal lane instead of waiting forever.
      const lane = fastLaneSlots > 0 ? laneOf(job) : "normal";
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
      if (!(await this.#launch(job, lane, roots))) {
        // Its `running` status could not be saved: it stays queued, in memory and in the store,
        // and is tried again on the next change (a submission, a finished job).
        this.#queued.splice(index, 0, job);
        index += 1;
      }
    }
  }

  /** False when the job could not be marked running and must stay queued. */
  async #launch(job: Job, lane: Lane, roots: ReadonlySet<string>): Promise<boolean> {
    const moved = await this.#transitionAndSave(job, "running");
    if (!moved.ok) return false;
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
      await this.#settleAndRemember(entry.job, "failed", started.error);
      return true;
    }
    entry.handle = started.value;
    return true;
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
        const next = settle(job, "waitingInput", this.#deps.clock.now());
        if (!next.ok) {
          this.#deps.logger.error("A job cannot change its status", { jobId: id, error: next.error });
          return;
        }
        // The worker waits for an answer whether or not the status is saved (R-B3): an unsaved
        // `waitingInput` is kept in memory and published like any other unsaved status, so the
        // question reaches the user and the answer (which saves `running`) lets the job go on.
        const saved = await this.#save(next.value);
        if (!saved.ok) this.#deps.events.publish({ type: "job.updated", job: next.value });
        running.job = next.value;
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
    await this.#settleAndRemember(finished, to, error);
  }

  /**
   * Moves a job that leaves memory to its next status. When saving fails, the state is kept in
   * `#unsaved` (and published, so clients see it) instead of being lost. Undefined when the
   * transition itself is invalid.
   */
  async #settleAndRemember(job: Job, to: JobStatus, error?: DomainError): Promise<Job | undefined> {
    const next = settle(job, to, this.#deps.clock.now(), error);
    if (!next.ok) {
      this.#deps.logger.error("A job cannot change its status", { jobId: job.id, to, error: next.error });
      return undefined;
    }
    const saved = await this.#save(next.value);
    if (!saved.ok) {
      this.#unsaved.set(job.id, next.value);
      this.#deps.events.publish({ type: "job.updated", job: next.value });
    }
    return next.value;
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
      this.#deps.logger.error("Cannot save a job", { jobId: job.id, status: job.status, error: saved.error });
      return saved;
    }
    this.#unsaved.delete(job.id);
    this.#deps.events.publish({ type: "job.updated", job });
    return ok();
  }
}

/** Whether two drafts list the same sources in the same order. */
function sameSources(a: Job, b: Job): boolean {
  const left = a.draft?.sources ?? [];
  const right = b.draft?.sources ?? [];
  return left.length === right.length && left.every((path, index) => right[index]?.equals(path) === true);
}
