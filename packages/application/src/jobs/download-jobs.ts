import {
  type DomainError,
  type DownloadRun,
  domainError,
  downloadInterrupted,
  downloadPlan,
  err,
  type Job,
  type JobId,
  ok,
  type PlanId,
  type Result,
  transitionJob,
  type UserId,
} from "@fdash-app/domain";
import type { Clock } from "../ports/clock.ts";
import type { DownloadFile, DownloadScheduler } from "../ports/download-scheduler.ts";
import type { IncomingBinaryStream } from "../ports/message-transport.ts";
import { ByteSourceError } from "../ports/vfs-provider.ts";
import type { JobSaver } from "./job-saver.ts";
import type { Serial } from "./upload-jobs.ts";

/**
 * A download unclaimed for this long fails (ADR-0033): its browser never fetched it. The
 * maintenance pass checks it, so it fails between this and this plus the maintenance interval.
 */
export const DOWNLOAD_CLAIM_MS = 2 * 60 * 1000;

/** What the coordinator does for the download jobs. */
export interface DownloadCoordination {
  /** Queues a claimed download to run (on the chain). */
  readonly enqueue: (job: Job) => Promise<void>;
  /** Cancels a download (off the chain): its browser went away. */
  readonly cancel: (id: JobId) => Promise<unknown>;
  /** A restart is scheduled: new downloads are refused. */
  readonly held: () => boolean;
}

/**
 * Where a download's file is: its stream (not there yet, arrived, or never coming because the job
 * ended) and, once the job ended, why it ended without the file (its error).
 */
class FileSlot {
  readonly arrived: Promise<IncomingBinaryStream>;
  /** The job's error once it ended (a cancel when it has none). */
  readonly ended: Promise<DomainError>;
  #resolve: (stream: IncomingBinaryStream) => void = () => undefined;
  #reject: (error: unknown) => void = () => undefined;
  #end: (error: DomainError) => void = () => undefined;
  #settled = false;

  constructor() {
    this.arrived = new Promise((resolve, reject) => {
      this.#resolve = resolve;
      this.#reject = reject;
    });
    // A slot nobody reads (the browser never came) must not reject unhandled.
    this.arrived.catch(() => undefined);
    this.ended = new Promise((resolve) => {
      this.#end = resolve;
    });
  }

  /** False when the slot was settled already (a second stream, or one after the end). */
  offer(stream: IncomingBinaryStream): boolean {
    if (this.#settled) return false;
    this.#settled = true;
    this.#resolve(stream);
    return true;
  }

  /** The job ended with `error`: a stream that has not come never will. */
  end(error: DomainError): void {
    this.#end(error);
    if (this.#settled) return;
    this.#settled = true;
    this.#reject(new ByteSourceError(error));
  }
}

/** A download job this holds: its run, whether its browser claimed it and where its file comes. */
interface DownloadEntry {
  /** The job while it is unclaimed; once claimed the coordinator holds its state. */
  job: Job;
  readonly run: DownloadRun;
  claimed: boolean;
  readonly file: FileSlot;
}

/**
 * The download jobs of the `JobCoordinator` (ADR-0033), its `downloads`. A new download waits,
 * unclaimed and without a worker, until its browser fetches it; then it is queued and runs in a
 * worker like a plan job. Its file comes on the worker's binary stream (`offer`), which the claim's
 * bytes read; when the job ends, a file that never came fails the bytes with the job's error.
 * Every change runs on the coordinator's chain.
 */
export class DownloadJobs implements DownloadScheduler {
  readonly #clock: Clock;
  readonly #saver: JobSaver;
  readonly #serial: Serial;
  readonly #coordination: DownloadCoordination;
  readonly #entries = new Map<JobId, DownloadEntry>();

  constructor(clock: Clock, saver: JobSaver, serial: Serial, coordination: DownloadCoordination) {
    this.#clock = clock;
    this.#saver = saver;
    this.#serial = serial;
    this.#coordination = coordination;
  }

  /** The job of an unclaimed download, if this holds one. */
  current(id: JobId): Job | undefined {
    const entry = this.#entries.get(id);
    return entry !== undefined && !entry.claimed ? entry.job : undefined;
  }

  /** The run of a download this holds. */
  run(id: JobId): DownloadRun | undefined {
    return this.#entries.get(id)?.run;
  }

  /** The job with what it runs as its plan, for its lane, roots and plugins; never saved. */
  planned(job: Job): Job {
    const run = this.run(job.id);
    return run === undefined ? job : { ...job, plan: downloadPlan(job.id as string as PlanId, run) };
  }

  createDownload(job: Job, run: DownloadRun): Promise<Result<Job, DomainError>> {
    return this.#serial(() => this.#create(job, run));
  }

  claimDownload(id: JobId, ownerId: UserId): Promise<Result<DownloadFile, DomainError>> {
    return this.#serial(() => this.#claim(id, ownerId));
  }

  expireUnclaimedDownloads(createdBefore: number): Promise<Result<number, DomainError>> {
    return this.#serial(async () => {
      let expired = 0;
      for (const entry of [...this.#entries.values()]) {
        if (entry.claimed || entry.job.createdAt >= createdBefore) continue;
        await this.#endUnclaimed(entry, "failed", downloadInterrupted("notFetched"));
        expired += 1;
      }
      return ok(expired);
    });
  }

  /** The worker of download `id` began its file (on the chain). A stream nobody waits for is cancelled. */
  offer(id: JobId, stream: IncomingBinaryStream): void {
    const entry = this.#entries.get(id);
    if (entry === undefined || !entry.file.offer(stream)) stream.cancel();
  }

  /** Download `id` ended as `job` (on the chain): a file that has not come never will. */
  ended(job: Job): void {
    const entry = this.#entries.get(job.id);
    if (entry === undefined) return;
    this.#entries.delete(job.id);
    entry.file.end(job.error ?? cancelled(job.id));
  }

  /**
   * Cancels an unclaimed download, or answers `undefined` when `id` is none (a claimed one is
   * queued or running and cancelled by the coordinator); on the chain.
   */
  async cancelOnChain(id: JobId): Promise<Result<void, DomainError> | undefined> {
    const entry = this.#entries.get(id);
    if (entry === undefined || entry.claimed) return undefined;
    const ended = await this.#endUnclaimed(entry, "cancelled");
    return ended === undefined
      ? err(domainError("INVALID_TRANSITION", "The download cannot be cancelled", { jobId: id }))
      : ok();
  }

  async #create(job: Job, run: DownloadRun): Promise<Result<Job, DomainError>> {
    const known = this.#entries.get(job.id)?.job;
    if (known !== undefined) return ok(known);
    const stored = await this.#saver.load(job.id);
    if (stored.ok || stored.error.code !== "NOT_FOUND") return stored;
    if (job.kind !== "download" || job.status !== "queued") {
      return err(
        domainError("INVALID_TRANSITION", "Only a new queued download job can be created", { jobId: job.id }),
      );
    }
    // A scheduled restart would end the download; the browser could not continue it.
    if (this.#coordination.held()) {
      return err(
        domainError("CONFLICT", "fdash restarts soon; download after the restart", { jobId: job.id }),
      );
    }
    const saved = await this.#saver.save(job);
    if (!saved.ok) return saved;
    this.#entries.set(job.id, { job, run, claimed: false, file: new FileSlot() });
    return ok(job);
  }

  async #claim(id: JobId, ownerId: UserId): Promise<Result<DownloadFile, DomainError>> {
    const entry = this.#entries.get(id);
    if (entry === undefined || entry.job.ownerId !== ownerId) {
      const stored = await this.#saver.load(id);
      if (!stored.ok || stored.value.ownerId !== ownerId || stored.value.kind !== "download") {
        return err(domainError("NOT_FOUND", "Download not found", { jobId: id }));
      }
      return err(
        domainError("INVALID_TRANSITION", "The download ended", { jobId: id, status: stored.value.status }),
      );
    }
    if (entry.claimed) {
      return err(domainError("INVALID_TRANSITION", "The download was fetched already", { jobId: id }));
    }
    entry.claimed = true;
    await this.#coordination.enqueue(entry.job);
    return ok({
      fileName: entry.run.fileName,
      mime: entry.run.mime,
      bytes: this.#bytes(id, entry.file),
      cancel: () => void this.#coordination.cancel(id),
    });
  }

  /**
   * The file's bytes once its stream arrives. Stopping before the end (the browser went away)
   * cancels the job and drops the rest of the stream.
   */
  async *#bytes(id: JobId, file: FileSlot): AsyncGenerator<Uint8Array> {
    let complete = false;
    let stream: IncomingBinaryStream | undefined;
    try {
      stream = await file.arrived;
      try {
        for await (const chunk of stream) yield chunk;
      } catch {
        // The worker aborted the stream: the job failed or was cancelled; say how it ended.
        throw new ByteSourceError(await file.ended);
      }
      complete = true;
    } finally {
      if (!complete) {
        stream?.cancel();
        void this.#coordination.cancel(id);
      }
    }
  }

  async #endUnclaimed(
    entry: DownloadEntry,
    to: "failed" | "cancelled",
    error?: DomainError,
  ): Promise<Job | undefined> {
    this.#entries.delete(entry.job.id);
    // A queued job fails through `running`, the only status it may fail from.
    const from =
      to === "failed" ? transitionJob(entry.job, "running", { now: this.#clock.now() }) : ok(entry.job);
    const ended = from.ok ? await this.#saver.settleAndRemember(from.value, to, error) : undefined;
    entry.file.end(error ?? cancelled(entry.job.id));
    return ended;
  }
}

function cancelled(jobId: JobId): DomainError {
  return domainError("CANCELLED", "The download was cancelled", { jobId });
}
