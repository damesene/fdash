import type { DomainError, Job, JobId, Result } from "@fdash/domain";
import type { JobAnswer, JobQuestion } from "../jobs.ts";

/**
 * Accepts jobs for execution and controls them. Implemented by `JobCoordinator` in the application
 * layer (ADR-0007), which owns every status change of a job after its creation: use cases check
 * ownership and access, then ask this port; they never save a job's status themselves.
 *
 * Errors: `NOT_FOUND` for an unknown job, `INVALID_TRANSITION` when the job is in a status that
 * does not allow the request (for example cancelling a finished job).
 */
export interface JobScheduler {
  /**
   * Saves a new `queued` job and runs it when a slot is free. When a job with this id exists, it is
   * returned unchanged and nothing is saved (idempotent submission by plan id, G38). Answers the
   * job as it is after scheduling (it may already run).
   */
  submit(job: Job): Promise<Result<Job, DomainError>>;

  /**
   * Queues an interrupted job again with the next attempt (brief 7.4). `INVALID_TRANSITION` for any
   * other status and for a job marked `notResumable`. Answers the job as it is after scheduling.
   */
  resume(id: JobId): Promise<Result<Job, DomainError>>;

  /**
   * Removes a finished, interrupted or draft job with its steps and logs, and publishes
   * `job.removed`. A queued or active job must be cancelled first (`INVALID_TRANSITION`).
   */
  discard(id: JobId): Promise<Result<void, DomainError>>;

  /** Requests cancellation. Completes when the request is recorded, not when the job stops. */
  cancel(id: JobId): Promise<Result<void, DomainError>>;

  /** Delivers the answer to the job's pending question. */
  answer(id: JobId, answer: JobAnswer): Promise<Result<void, DomainError>>;

  /**
   * What only the scheduler knows about an active job: its live state (progress is kept in memory
   * between saves) and the question it waits on, or a newer state of a job whose last save failed.
   * `undefined` when the stored job is current.
   */
  live(id: JobId): LiveJob | undefined;
}

export interface LiveJob {
  readonly job: Job;
  readonly question?: JobQuestion;
}
