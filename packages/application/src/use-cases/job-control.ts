import { type DomainError, type JobId, ok, type Result, type UserIdentity } from "@fdash-app/domain";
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

/** The statuses "Clear finished" removes: jobs that ended well. Failed ones stay (they carry Retry). */
const CLEARED_STATUSES = ["succeeded", "cancelled"] as const;

/**
 * "Clear finished" in the jobs list (owner decision 2026-12-21): removes the user's done and
 * cancelled jobs from the history, each like `DiscardJob` (with `job.removed`). Failed, interrupted,
 * waiting, queued and running jobs stay. A job the access policy refuses is left alone, and one
 * removed meanwhile (another browser) is skipped, so a repeat removes nothing more. Answers how
 * many it removed.
 */
export class ClearFinishedJobs {
  readonly #deps: ControlDeps;

  constructor(deps: ControlDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity): Promise<Result<number, DomainError>> {
    const listed = await this.#deps.jobs.list({ owner: { id: identity.id }, statuses: CLEARED_STATUSES });
    if (!listed.ok) return listed;
    let removed = 0;
    for (const job of listed.value) {
      const allowed = await this.#deps.access.check(identity, "control", {
        kind: "job",
        jobId: job.id,
        ownerId: job.ownerId,
      });
      if (!allowed.ok) continue;
      const discarded = await this.#deps.scheduler.discard(job.id);
      if (discarded.ok) removed += 1;
      else if (discarded.error.code !== "NOT_FOUND") return discarded;
    }
    return ok(removed);
  }
}
