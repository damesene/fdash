import type { DomainError, DownloadRun, EntryName, Job, JobId, Result, UserId } from "@fdash-app/domain";
import type { ByteSource } from "./vfs-provider.ts";

/** The file of a claimed download, as the HTTP response sends it. */
export interface DownloadFile {
  readonly fileName: EntryName;
  readonly mime: string;
  /**
   * The bytes the job's plugin writes, as they come from its worker. It waits while the job is
   * queued; it fails with a `ByteSourceError` when the job fails or is cancelled before the file is
   * complete, so the response ends without its last chunk. A consumer that stops reading before the
   * end (the browser went away) cancels the job.
   */
  readonly bytes: ByteSource;
  /** The browser went away before the file was complete (also while it waits): cancels the job. */
  cancel(): void;
}

/**
 * The state of download jobs (ADR-0033), owned by the `JobCoordinator` like every other job state
 * (ADR-0007): a download waits, unclaimed and without a worker, until its browser fetches it; then
 * it is queued and runs in a worker like a plan job, and its file arrives on a binary stream of
 * the worker's link.
 *
 * Errors: `NOT_FOUND` for an unknown download or one of another user, `INVALID_TRANSITION` for one
 * that was claimed already or has ended.
 */
export interface DownloadScheduler {
  /**
   * Saves a new `queued` download job and keeps its run in memory, unclaimed (no worker starts).
   * When the id exists, the job is answered unchanged.
   */
  createDownload(job: Job, run: DownloadRun): Promise<Result<Job, DomainError>>;

  /** Claims download `id` of `ownerId` for the browser's request, once: the job queues to run. */
  claimDownload(id: JobId, ownerId: UserId): Promise<Result<DownloadFile, DomainError>>;

  /**
   * Fails the downloads still unclaimed that were created before `createdBefore` (milliseconds
   * since the epoch): their browser never fetched them. Answers how many.
   */
  expireUnclaimedDownloads(createdBefore: number): Promise<Result<number, DomainError>>;

  /**
   * A download job with what it runs (one `pluginOperation` step) as its plan, for finding the
   * plugins and mounts it uses; the job unchanged when its run is not held here. Never saved.
   */
  planned(job: Job): Job;
}
