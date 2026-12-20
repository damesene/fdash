import {
  consumeCutDraft,
  type DomainError,
  domainError,
  err,
  type Job,
  type JobId,
  ok,
  type Plan,
  type Result,
} from "@fdash/domain";
import type { Clock } from "../ports/clock.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { JobSaver } from "./job-saver.ts";

export interface JobDraftsDeps {
  readonly jobs: JobRepository;
  readonly events: EventPublisher;
  readonly clock: Clock;
}

/** What the drafts need from the `JobCoordinator` that owns them. */
export interface DraftHost {
  /** The job as the coordinator holds it in memory, if it does. */
  current(id: JobId): Job | undefined;
  /** Queues a job that was just saved as `queued` and starts what has room. */
  enqueue(job: Job): Promise<void>;
}

/**
 * Clipboard drafts as jobs: created, changed, pasted (a cut draft becomes the queued
 * job of its first paste) and expired. The `JobCoordinator` calls these on its chain, so they
 * never interleave with other status changes.
 */
export class JobDrafts {
  readonly #deps: JobDraftsDeps;
  readonly #saver: JobSaver;
  readonly #host: DraftHost;

  constructor(deps: JobDraftsDeps, saver: JobSaver, host: DraftHost) {
    this.#deps = deps;
    this.#saver = saver;
    this.#host = host;
  }

  async create(job: Job): Promise<Result<Job, DomainError>> {
    if (job.status !== "draft" || job.draft === undefined) {
      return err(
        domainError("INVALID_TRANSITION", `Only a draft can be created, not '${job.status}'`, {
          jobId: job.id,
        }),
      );
    }
    const stored = await this.#saver.load(job.id);
    if (stored.ok || this.#host.current(job.id) !== undefined) {
      return err(domainError("CONFLICT", "A job with this id exists", { jobId: job.id }));
    }
    if (stored.error.code !== "NOT_FOUND") return stored;
    const saved = await this.#saver.save(job);
    return saved.ok ? ok(job) : saved;
  }

  async update(
    id: JobId,
    change: (draft: Job) => Result<Job, DomainError>,
  ): Promise<Result<Job, DomainError>> {
    const draft = await this.#load(id);
    if (!draft.ok) return draft;
    const changed = change(draft.value);
    if (!changed.ok) return changed;
    const next = changed.value;
    if (next.id !== id || next.status !== "draft" || next.draft === undefined) {
      return err(domainError("INVALID_TRANSITION", "A draft change must keep a draft", { jobId: id }));
    }
    const saved = await this.#saver.save(next);
    return saved.ok ? ok(next) : saved;
  }

  async consume(basedOn: Job, plan: Plan): Promise<Result<Job, DomainError>> {
    const draft = await this.#load(basedOn.id);
    if (!draft.ok) return draft;
    if (!sameSources(draft.value, basedOn)) {
      return err(
        domainError("CONFLICT", "The clipboard changed meanwhile; paste again", { jobId: basedOn.id }),
      );
    }
    const queued = consumeCutDraft(draft.value, plan, this.#deps.clock.now());
    if (!queued.ok) return queued;
    const saved = await this.#saver.save(queued.value);
    if (!saved.ok) return saved;
    await this.#host.enqueue(queued.value);
    return ok(this.#host.current(basedOn.id) ?? queued.value);
  }

  async expire(createdBefore: number): Promise<Result<number, DomainError>> {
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
  }

  /** A stored draft; `INVALID_TRANSITION` when the job is something else (a pasted cut draft). */
  async #load(id: JobId): Promise<Result<Job, DomainError>> {
    const current = this.#host.current(id);
    const job = current === undefined ? await this.#saver.load(id) : ok(current);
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
}

/** Whether two drafts list the same sources in the same order. */
function sameSources(a: Job, b: Job): boolean {
  const left = a.draft?.sources ?? [];
  const right = b.draft?.sources ?? [];
  return left.length === right.length && left.every((path, index) => right[index]?.equals(path) === true);
}
