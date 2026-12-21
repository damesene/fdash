import { type DomainError, domainError } from "./errors.ts";
import type { Job, JobStatus } from "./job.ts";
import { err, ok, type Result } from "./result.ts";

/**
 * Allowed transitions. The domain owns this state machine and rejects everything else.
 *
 * `draft → queued` is Start or a paste of a job waiting for Start: the waiting job itself becomes the
 * job, with its id, for every kind (copy, cut, plan template; `consumeDraft`).
 */
export const JOB_TRANSITIONS: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  draft: ["queued", "cancelled"],
  queued: ["running", "cancelled"],
  running: ["waitingInput", "cancelling", "succeeded", "failed", "interrupted"],
  waitingInput: ["running", "cancelling", "interrupted"],
  cancelling: ["cancelled", "failed", "interrupted"],
  succeeded: [],
  failed: [],
  cancelled: [],
  interrupted: ["queued", "cancelled"],
};

const TERMINAL: ReadonlySet<JobStatus> = new Set(["succeeded", "failed", "cancelled"]);
const ACTIVE: ReadonlySet<JobStatus> = new Set(["running", "waitingInput", "cancelling"]);

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return JOB_TRANSITIONS[from].includes(to);
}

/** Finished for good: no transition leaves this status. */
export function isTerminal(status: JobStatus): boolean {
  return TERMINAL.has(status);
}

/** A worker process is (or should be) running for the job. */
export function isActive(status: JobStatus): boolean {
  return ACTIVE.has(status);
}

export interface TransitionOptions {
  /** Current time in milliseconds since the Unix epoch. */
  readonly now: number;
  /** Required context when moving to `failed`; ignored otherwise. */
  readonly error?: DomainError;
}

/**
 * Moves a job to `to`, maintaining the timestamps and the attempt counter:
 * `startedAt` is set on the first `running`, `finishedAt` on a terminal status, and resuming an
 * interrupted job (`interrupted → queued`) increments `attempt`.
 */
export function transitionJob(job: Job, to: JobStatus, options: TransitionOptions): Result<Job, DomainError> {
  if (!canTransition(job.status, to)) {
    return err(
      domainError("INVALID_TRANSITION", `A job cannot go from '${job.status}' to '${to}'`, {
        jobId: job.id,
        from: job.status,
        to,
      }),
    );
  }
  if (job.status === "interrupted" && to === "queued" && job.notResumable !== undefined) {
    return err(
      domainError("INVALID_TRANSITION", `This job cannot be resumed: ${job.notResumable.reason}`, {
        jobId: job.id,
      }),
    );
  }
  if (to === "failed" && options.error === undefined) {
    return err(domainError("VALIDATION_ERROR", "A failed job needs an error", { jobId: job.id }));
  }
  // Waiting for a worker to start (R-B1) ends with any status change.
  const { waiting: _ended, ...progress } = job.progress;
  const next: Job = {
    ...job,
    progress,
    status: to,
    ...(to === "running" && job.startedAt === undefined ? { startedAt: options.now } : {}),
    ...(isTerminal(to) ? { finishedAt: options.now } : {}),
    ...(job.status === "interrupted" && to === "queued" ? { attempt: job.attempt + 1 } : {}),
    ...(to === "failed" && options.error !== undefined ? { error: options.error } : {}),
  };
  return ok(next);
}
