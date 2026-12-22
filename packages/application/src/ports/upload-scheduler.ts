import type {
  DomainError,
  EntryName,
  Job,
  JobId,
  Result,
  UploadConflictPolicy,
  UploadRun,
  UserId,
  VfsPath,
} from "@fdash-app/domain";

/** What `beginFile` answers: the file to write now, or that this index was received already. */
export type UploadFileTicket =
  | {
      readonly kind: "write";
      /** The folder the file goes into and its name. */
      readonly dir: VfsPath;
      readonly name: EntryName;
      readonly conflictPolicy: UploadConflictPolicy;
      /** The size the job announced for this file: exactly this many bytes must arrive. */
      readonly size: number;
    }
  | { readonly kind: "received" };

/** How the writing of one file ended. */
export type UploadFileOutcome =
  | { readonly kind: "written"; readonly bytes: number }
  | { readonly kind: "failed"; readonly error: DomainError }
  /** The browser's request ended before the file did (a closed tab, a lost connection). */
  | { readonly kind: "clientGone" };

/**
 * The state of upload jobs (ADR-0029), owned by the `JobCoordinator` like every other job state
 * (ADR-0007): an upload takes no worker lane, its bytes are written by the use case that receives
 * them, and the coordinator says which file comes next, counts progress, cancels and ends it.
 *
 * Errors: `NOT_FOUND` for an unknown upload or one of another user, `INVALID_TRANSITION` for an
 * upload that ended (cancelled, failed, done).
 */
export interface UploadScheduler {
  /**
   * Saves a new `queued` upload job as `running` and holds its files in memory; an upload without
   * files (only folders) is done at once. When the id exists, the job is answered unchanged.
   */
  startUpload(job: Job, run: UploadRun): Promise<Result<Job, DomainError>>;

  /**
   * Announces that file `index` of upload `id` arrives now. Files come one after another, in
   * order: an earlier index is answered `received` (a repeated request), a later one or a second
   * file at once is `VALIDATION_ERROR`. `abort` is called when the user cancels the upload while
   * the file is written.
   */
  beginFile(
    id: JobId,
    ownerId: UserId,
    index: number,
    abort: () => void,
  ): Promise<Result<UploadFileTicket, DomainError>>;

  /** Bytes of the file being written so far (published as progress, at most a few times a second). */
  fileProgress(id: JobId, index: number, bytes: number): void;

  /**
   * Ends file `index`: a written file counts and the last one finishes the job; a failure fails
   * it, unless the user cancelled it meanwhile, which makes it `cancelled`. Answers the job.
   */
  endFile(id: JobId, index: number, outcome: UploadFileOutcome): Promise<Result<Job, DomainError>>;

  /**
   * Fails the running uploads that waited for their next file since before `idleBefore`
   * (milliseconds since the epoch): the browser that sends them is gone. Answers how many.
   */
  expireStalledUploads(idleBefore: number): Promise<Result<number, DomainError>>;
}
