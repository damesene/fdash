import {
  type DomainError,
  domainError,
  err,
  isActive,
  type JobId,
  ok,
  type Result,
  transitionJob,
  type UserIdentity,
} from "@fdash/domain";
import type { JobAnswer } from "../jobs.ts";
import type { JobDeps, JobView } from "./job-deps.ts";
import { ownJob } from "./job-queries.ts";

type ControlDeps = Pick<JobDeps, "jobs" | "access" | "scheduler" | "clock">;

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
 * Runs an interrupted job again (brief 7.4): it is queued with the next attempt number, and its
 * worker skips the steps completed before. A job marked `notResumable` is refused by the domain.
 */
export class ResumeJob {
  readonly #deps: ControlDeps;

  constructor(deps: ControlDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, id: JobId): Promise<Result<JobView, DomainError>> {
    const own = await ownJob(this.#deps, identity, id, "control");
    if (!own.ok) return own;
    const queued = transitionJob(own.value.job, "queued", { now: this.#deps.clock.now() });
    if (!queued.ok) return queued;
    const saved = await this.#deps.jobs.save(queued.value);
    if (!saved.ok) return saved;
    const submitted = await this.#deps.scheduler.submit(queued.value);
    if (!submitted.ok) return submitted;
    return ok({ job: queued.value });
  }
}

/**
 * Removes a job from the list. An interrupted job or a draft is cancelled first (discarded); an
 * active or queued job must be cancelled by the user first.
 */
export class DiscardJob {
  readonly #deps: ControlDeps;

  constructor(deps: ControlDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, id: JobId): Promise<Result<void, DomainError>> {
    const own = await ownJob(this.#deps, identity, id, "control");
    if (!own.ok) return own;
    const { status } = own.value.job;
    if (isActive(status) || status === "queued") {
      return err(
        domainError("INVALID_TRANSITION", "Cancel the job before removing it", { jobId: id, status }),
      );
    }
    if (status === "interrupted" || status === "draft") {
      const cancelled = await this.#deps.scheduler.cancel(id);
      if (!cancelled.ok) return cancelled;
    }
    return this.#deps.jobs.delete(id);
  }
}
