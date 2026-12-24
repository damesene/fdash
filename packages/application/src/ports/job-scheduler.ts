import type { DomainError, IntendedStep, Job, JobId, Plan, Result } from "@fdash-app/domain";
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
   * Saves a new draft (status `draft`: a clipboard draft, brief 11.5, or a plan template, ADR-0027) and announces it with `job.updated`.
   * `INVALID_TRANSITION` for any other status, `CONFLICT` when the id is taken.
   */
  createDraft(job: Job): Promise<Result<Job, DomainError>>;

  /**
   * Changes a stored clipboard draft (adds sources). `change` gets the draft as it is now, after every
   * earlier request, so two additions at once never lose items; what it returns must still be a
   * draft. `INVALID_TRANSITION` when the job is no longer a draft (already pasted or started).
   */
  updateDraft(id: JobId, change: (draft: Job) => Result<Job, DomainError>): Promise<Result<Job, DomainError>>;

  /**
   * Starts a draft, which its first start uses up (a clipboard draft's paste, any Start): the
   * draft itself becomes the queued job that executes `plan` (domain `consumeDraft`) and runs like
   * a submitted job. `basedOn` is the draft the plan was built and checked from; when it changed
   * meanwhile the result is `CONFLICT` and nothing happens. `INVALID_TRANSITION` when the job is
   * no longer a draft (started already).
   */
  consumeDraft(basedOn: Job, plan: Plan): Promise<Result<Job, DomainError>>;

  /**
   * Queues an interrupted job again with the next attempt (brief 7.4). `INVALID_TRANSITION` for any
   * other status and for a job marked `notResumable`. Answers the job as it is after scheduling.
   */
  resume(id: JobId): Promise<Result<Job, DomainError>>;

  /**
   * Retries a failed job by a new one (owner decision 2026-12-21): marks the failed job with
   * `retriedAs` (domain `markRetried`, published with `job.updated`), then saves and queues
   * `retry`, a new `queued` job, like `submit`. `carried` are the steps the failed job began
   * (domain `carriedSteps`), stored as the retry's own before its worker starts, so it judges them
   * like a resumed job. `INVALID_TRANSITION` when the job is not failed,
   * `CONFLICT` when it was retried already; nothing changes then.
   */
  retry(failedId: JobId, retry: Job, carried: readonly IntendedStep[]): Promise<Result<Job, DomainError>>;

  /**
   * Removes a finished, interrupted or draft job with its steps and logs, and publishes
   * `job.removed`. A queued or active job must be cancelled first (`INVALID_TRANSITION`).
   */
  discard(id: JobId): Promise<Result<void, DomainError>>;

  /**
   * Removes every draft created before `createdBefore` (milliseconds since the epoch; drafts expire,
   * `jobs.draftExpiryHours`) and publishes `job.removed` with its owner for each, like `discard`.
   * Runs in order with the other requests, so an `updateDraft` or `consumeDraft` that arrives
   * later finds the draft gone (`NOT_FOUND`) and never saves it again. Returns how many were removed.
   */
  expireDrafts(createdBefore: number): Promise<Result<number, DomainError>>;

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
  /** A queued job held because a restart is scheduled (brief 11.11). */
  readonly holdReason?: "restart";
}
