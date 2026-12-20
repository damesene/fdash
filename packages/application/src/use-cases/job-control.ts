import type { DomainError, JobId, Result, UserIdentity } from "@fdash/domain";
import type { JobAnswer } from "../jobs.ts";
import type { JobDeps, JobView } from "./job-deps.ts";
import { ownJob } from "./job-queries.ts";

type ControlDeps = Pick<JobDeps, "jobs" | "access" | "scheduler">;

/** Asks a job to stop: a queued job is cancelled at once, a running one through its worker. */
export class CancelJob {
  readonly #deps: ControlDeps;

  constructor(deps: ControlDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, id: JobId): Promise<Result<JobView, DomainError>> {
    const own = await ownJob(this.#deps, identity, id, "control");
    if (!own.ok) return own;
    const cancelled = await this.#deps.scheduler.cancel(id);
    if (!cancelled.ok) return cancelled;
    return ownJob(this.#deps, identity, id, "read");
  }
}

/** Answers the question a job waits on (a conflict). */
export class AnswerJob {
  readonly #deps: ControlDeps;

  constructor(deps: ControlDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, id: JobId, answer: JobAnswer): Promise<Result<JobView, DomainError>> {
    const own = await ownJob(this.#deps, identity, id, "control");
    if (!own.ok) return own;
    const answered = await this.#deps.scheduler.answer(id, answer);
    if (!answered.ok) return answered;
    return ownJob(this.#deps, identity, id, "read");
  }
}

/**
 * Runs an interrupted job again (brief 7.4): the scheduler queues it with the next attempt number,
 * and its worker skips the steps completed before. A job marked `notResumable` is refused by the
 * domain.
 */
export class ResumeJob {
  readonly #deps: ControlDeps;

  constructor(deps: ControlDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, id: JobId): Promise<Result<JobView, DomainError>> {
    const own = await ownJob(this.#deps, identity, id, "control");
    if (!own.ok) return own;
    const resumed = await this.#deps.scheduler.resume(id);
    if (!resumed.ok) return resumed;
    return ownJob(this.#deps, identity, id, "read");
  }
}

/**
 * Removes a finished, interrupted or draft job from the list; the scheduler publishes
 * `job.removed`. A queued or active job must be cancelled by the user first.
 */
export class DiscardJob {
  readonly #deps: ControlDeps;

  constructor(deps: ControlDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, id: JobId): Promise<Result<void, DomainError>> {
    const own = await ownJob(this.#deps, identity, id, "control");
    if (!own.ok) return own;
    return this.#deps.scheduler.discard(id);
  }
}
