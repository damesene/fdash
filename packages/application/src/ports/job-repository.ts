import type { DomainError, Job, JobId, JobStatus, JobStep, Result, StepRef, UserId } from "@fdash-app/domain";
import type { JobReport } from "../plugins.ts";

export interface JobListFilter {
  /**
   * Whose jobs. Required, so a use case cannot forget to filter by identity; `"all"` is for the
   * coordinator and maintenance only.
   */
  readonly owner: { readonly id: UserId } | "all";
  readonly statuses?: readonly JobStatus[];
  /** Newest first; at most this many. */
  readonly limit?: number;
}

export interface JobLogEntry {
  /** Milliseconds since the Unix epoch. */
  readonly ts: number;
  readonly level: "debug" | "info" | "warn" | "error";
  readonly message: string;
}

/**
 * Durable storage of jobs, their completed steps and logs. Only the server process holds an
 * implementation (single writer).
 *
 * Promises: `save` is atomic per job; `saveSteps` is atomic per batch and idempotent per
 * `(jobId, ref)`; all methods are safe to call concurrently. Failures of the store itself are
 * reported as `IO_ERROR`.
 */
export interface JobRepository {
  /** Inserts or replaces the job record. */
  save(job: Job): Promise<Result<void, DomainError>>;

  /** The job, or `NOT_FOUND`. Ownership is checked by the caller. */
  get(id: JobId): Promise<Result<Job, DomainError>>;

  list(filter: JobListFilter): Promise<Result<readonly Job[], DomainError>>;

  /** Records completed steps of a job in one batch. */
  saveSteps(jobId: JobId, steps: readonly JobStep[]): Promise<Result<void, DomainError>>;

  /** Refs of steps already done or skipped, used to resume an interrupted job. */
  completedStepRefs(jobId: JobId): Promise<Result<ReadonlySet<StepRef>, DomainError>>;

  /** Appends log lines; the store caps the number kept per job. */
  appendLogs(jobId: JobId, entries: readonly JobLogEntry[]): Promise<Result<void, DomainError>>;

  /** Removes a job with its steps and logs. Missing job: `NOT_FOUND`. */
  /**
   * Stores the report a plugin task produced, once, before the job is saved as finished. It is
   * removed with the job.
   */
  saveReport(jobId: JobId, report: JobReport): Promise<Result<void, DomainError>>;

  /** The report of a job; `NOT_FOUND` when it has none. */
  report(jobId: JobId): Promise<Result<JobReport, DomainError>>;

  delete(id: JobId): Promise<Result<void, DomainError>>;

  /**
   * Deletes finished jobs that finished before `finishedBefore` (milliseconds since the epoch).
   * Returns how many jobs were removed. Drafts are not touched: they expire through
   * `JobScheduler.expireDrafts`, which announces each removal.
   */
  prune(options: { readonly finishedBefore: number }): Promise<Result<number, DomainError>>;
}
