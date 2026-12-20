import {
  type DomainError,
  domainError,
  err,
  type Job,
  type JobId,
  type JobStatus,
  ok,
  type Result,
  type UserIdentity,
} from "@fdash/domain";
import type { AccessAction } from "../ports/access-policy.ts";
import type { JobDeps, JobView } from "./job-deps.ts";

/** At most this many jobs per list (newest first); older finished jobs are pruned by retention. */
const JOB_LIST_LIMIT = 500;

/**
 * A job of the user with the access policy's consent; someone else's job looks missing. The view
 * carries the scheduler's live state while the job runs.
 */
export async function ownJob(
  deps: Pick<JobDeps, "jobs" | "access" | "scheduler">,
  identity: UserIdentity,
  id: JobId,
  action: AccessAction,
): Promise<Result<JobView, DomainError>> {
  const stored = await deps.jobs.get(id);
  if (!stored.ok) return stored;
  if (stored.value.ownerId !== identity.id) {
    return err(domainError("NOT_FOUND", "Job not found", { jobId: id }));
  }
  const allowed = await deps.access.check(identity, action, { kind: "job", jobId: id, ownerId: identity.id });
  if (!allowed.ok) return allowed;
  return ok(viewOf(deps, stored.value));
}

function viewOf(deps: Pick<JobDeps, "scheduler">, job: Job): JobView {
  const live = deps.scheduler.live(job.id);
  if (live === undefined) return { job };
  return live.question === undefined ? { job: live.job } : { job: live.job, question: live.question };
}

/** The user's jobs, newest first, optionally of some statuses (the jobs drawer). */
export class ListJobs {
  readonly #deps: Pick<JobDeps, "jobs" | "access" | "scheduler">;

  constructor(deps: Pick<JobDeps, "jobs" | "access" | "scheduler">) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    statuses?: readonly JobStatus[],
  ): Promise<Result<readonly JobView[], DomainError>> {
    const listed = await this.#deps.jobs.list({
      owner: { id: identity.id },
      limit: JOB_LIST_LIMIT,
      ...(statuses === undefined ? {} : { statuses }),
    });
    if (!listed.ok) return listed;
    const visible: JobView[] = [];
    for (const job of listed.value) {
      const allowed = await this.#deps.access.check(identity, "read", {
        kind: "job",
        jobId: job.id,
        ownerId: job.ownerId,
      });
      if (allowed.ok) visible.push(viewOf(this.#deps, job));
    }
    return ok(visible);
  }
}

export class GetJob {
  readonly #deps: Pick<JobDeps, "jobs" | "access" | "scheduler">;

  constructor(deps: Pick<JobDeps, "jobs" | "access" | "scheduler">) {
    this.#deps = deps;
  }

  execute(identity: UserIdentity, id: JobId): Promise<Result<JobView, DomainError>> {
    return ownJob(this.#deps, identity, id, "read");
  }
}
