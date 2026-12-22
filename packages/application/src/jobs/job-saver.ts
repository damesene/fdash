import { type DomainError, type Job, type JobId, type JobStatus, ok, type Result } from "@fdash-app/domain";
import type { Clock } from "../ports/clock.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { Logger } from "../ports/logger.ts";
import { settle } from "./job-rules.ts";

export interface JobSaverDeps {
  readonly jobs: JobRepository;
  readonly events: EventPublisher;
  readonly clock: Clock;
  readonly logger: Logger;
}

/**
 * How the `JobCoordinator` stores job states: every state is saved before it is published
 * (`job.updated`). When saving a job that leaves memory fails, its new state is kept as "unsaved":
 * it is published anyway and later reads start from it, so the job is never stuck in a stored
 * status that no longer holds. The next successful save clears it.
 */
export class JobSaver {
  readonly #deps: JobSaverDeps;
  readonly #unsaved = new Map<JobId, Job>();

  constructor(deps: JobSaverDeps) {
    this.#deps = deps;
  }

  /** The state of a job whose last save failed, if there is one. */
  unsaved(id: JobId): Job | undefined {
    return this.#unsaved.get(id);
  }

  /** Drops the unsaved state of a job that was removed. */
  forget(id: JobId): void {
    this.#unsaved.delete(id);
  }

  /** The latest state of a job not held in memory: an unsaved state wins over the store. */
  async load(id: JobId): Promise<Result<Job, DomainError>> {
    const unsaved = this.#unsaved.get(id);
    return unsaved === undefined ? this.#deps.jobs.get(id) : ok(unsaved);
  }

  /** Saves `job` and publishes it; a failure is logged and returned, nothing is published. */
  async save(job: Job): Promise<Result<void, DomainError>> {
    const saved = await this.#deps.jobs.save(job);
    if (!saved.ok) {
      this.#deps.logger.error("Cannot save a job", { jobId: job.id, status: job.status, error: saved.error });
      return saved;
    }
    this.#unsaved.delete(job.id);
    this.#deps.events.publish({ type: "job.updated", job });
    return ok();
  }

  /** Moves `job` to `to` and saves it; a failed transition or save is returned. */
  async transitionAndSave(job: Job, to: JobStatus, error?: DomainError): Promise<Result<Job, DomainError>> {
    const next = settle(job, to, this.#deps.clock.now(), error);
    if (!next.ok) return next;
    const saved = await this.save(next.value);
    return saved.ok ? next : saved;
  }

  /**
   * Moves a job that leaves memory to its next status. When saving fails, the state is kept as
   * unsaved (and published, so clients see it) instead of being lost. Undefined when the
   * transition itself is invalid.
   */
  async settleAndRemember(job: Job, to: JobStatus, error?: DomainError): Promise<Job | undefined> {
    const next = settle(job, to, this.#deps.clock.now(), error);
    if (!next.ok) {
      this.#deps.logger.error("A job cannot change its status", { jobId: job.id, to, error: next.error });
      return undefined;
    }
    const saved = await this.save(next.value);
    if (!saved.ok) {
      this.#unsaved.set(job.id, next.value);
      this.#deps.events.publish({ type: "job.updated", job: next.value });
    }
    return next.value;
  }
}
