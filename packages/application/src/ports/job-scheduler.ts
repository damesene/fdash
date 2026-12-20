import type { DomainError, Job, JobId, Result } from "@fdash/domain";
import type { JobAnswer } from "../jobs.ts";

/**
 * Accepts jobs for execution and controls running ones. Implemented by `JobCoordinator` in the
 * application layer (ADR-0007), which decides when and where a job runs; use cases only talk to this
 * port.
 *
 * Errors: `NOT_FOUND` for an unknown job, `INVALID_TRANSITION` when the job is in a status that
 * does not allow the request (for example cancelling a finished job).
 */
export interface JobScheduler {
  /** Takes a `queued` job (already saved) and runs it when a slot is free. */
  submit(job: Job): Promise<Result<void, DomainError>>;

  /** Requests cancellation. Completes when the request is recorded, not when the job stops. */
  cancel(id: JobId): Promise<Result<void, DomainError>>;

  /** Delivers the answer to the job's pending question. */
  answer(id: JobId, answer: JobAnswer): Promise<Result<void, DomainError>>;
}
