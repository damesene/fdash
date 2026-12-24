import type {
  DomainError,
  IntendedStep,
  Job,
  JobId,
  JobStatus,
  JobStep,
  RecordedStep,
  Result,
  StepRef,
  UserId,
  VfsPath,
} from "@fdash-app/domain";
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

/** Where a page of recorded steps starts and how long it is (keyset paging, F-07). */
export interface RecordedStepPageRequest {
  /** Only the steps of whole operations (`<index>:`), not those of the items in them. */
  readonly wholeOperations?: true;
  /** The last ref of the previous page; absent for the first page. */
  readonly after?: StepRef;
  /** Most steps in the page (at least 1). */
  readonly limit: number;
}

/** One page of recorded steps in the store's order (ascending ref). */
export interface RecordedStepPage {
  readonly steps: readonly RecordedStep[];
  /** Another page follows; ask for it with `after` set to the last ref of this one. */
  readonly more: boolean;
}

export interface JobLogEntry {
  /** Milliseconds since the Unix epoch. */
  readonly ts: number;
  readonly level: "debug" | "info" | "warn" | "error";
  readonly message: string;
}

/** Temporary files of a job that has ended which could not be removed yet. */
export interface LeftFiles {
  readonly jobId: JobId;
  readonly files: readonly VfsPath[];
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

  /** Records ended steps of a job in one batch; each replaces what was recorded of its ref. */
  saveSteps(jobId: JobId, steps: readonly JobStep[]): Promise<Result<void, DomainError>>;

  /**
   * Records steps about to begin, atomic per batch. Durable when it resolves: the job changes
   * nothing before that.
   */
  saveIntents(jobId: JobId, steps: readonly IntendedStep[]): Promise<Result<void, DomainError>>;

  /**
   * One page of the steps already done or skipped, and of those begun without a recorded end or
   * failed after their intent was saved (both `started`), used to resume or retry a job (F-07): ascending by ref, the refs after `page.after`, at most
   * `page.limit`. A job of millions of steps is read page by page, never as one list. Keyset paging:
   * steps saved between two calls appear in a later page only when they sort after `after`.
   */
  recordedSteps(jobId: JobId, page: RecordedStepPageRequest): Promise<Result<RecordedStepPage, DomainError>>;

  /**
   * Records every step `recordedSteps` answers for `from` as one of `to` too (a retry goes on after
   * them). In parts, so a job of millions of steps holds nobody up: until it resolves, or after an
   * error, `to` may have some of them only and must not run.
   */
  copyRecordedSteps(from: JobId, to: JobId): Promise<Result<void, DomainError>>;

  /** Appends log lines; the store caps the number kept per job. */
  appendLogs(jobId: JobId, entries: readonly JobLogEntry[]): Promise<Result<void, DomainError>>;

  /**
   * Stores the report a plugin task produced, once, before the job is saved as finished. It is
   * removed with the job.
   */
  saveReport(jobId: JobId, report: JobReport): Promise<Result<void, DomainError>>;

  /** The report of a job; `NOT_FOUND` when it has none. */
  report(jobId: JobId): Promise<Result<JobReport, DomainError>>;

  /**
   * Remembers temporary files of a job that has ended, for the next start. They are kept when the job
   * is deleted, until `forgetLeftFiles`.
   */
  saveLeftFiles(left: LeftFiles): Promise<Result<void, DomainError>>;

  leftFiles(): Promise<Result<readonly LeftFiles[], DomainError>>;

  forgetLeftFiles(jobIds: readonly JobId[]): Promise<Result<void, DomainError>>;

  /**
   * Marks stored jobs whose folders are about to be searched for temporary files. The mark goes with
   * the job, or with `clearUnsearched` once the search has ended.
   */
  markUnsearched(jobIds: readonly JobId[]): Promise<Result<void, DomainError>>;

  /** The marked jobs, in no particular order. */
  unsearchedJobs(): Promise<Result<readonly JobId[], DomainError>>;

  clearUnsearched(jobIds: readonly JobId[]): Promise<Result<void, DomainError>>;

  /** Removes a job with its steps and logs. Missing job: `NOT_FOUND`. */
  delete(id: JobId): Promise<Result<void, DomainError>>;

  /**
   * Deletes finished jobs that finished before `finishedBefore` (milliseconds since the epoch).
   * Returns how many jobs were removed. Drafts are not touched: they expire through
   * `JobScheduler.expireDrafts`, which announces each removal.
   */
  prune(options: { readonly finishedBefore: number }): Promise<Result<number, DomainError>>;
}
