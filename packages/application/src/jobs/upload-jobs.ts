import {
  type DomainError,
  domainError,
  err,
  type Job,
  type JobId,
  ok,
  type Result,
  type UploadRun,
  type UserId,
  uploadInterrupted,
} from "@fdash-app/domain";
import type { Clock } from "../ports/clock.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { UploadFileOutcome, UploadFileTicket, UploadScheduler } from "../ports/upload-scheduler.ts";
import type { JobSaver } from "./job-saver.ts";

/** Progress of an upload is published at most this often (bytes arrive in many small chunks). */
export const UPLOAD_PROGRESS_INTERVAL_MS = 250;

/** A running upload: its job as it is now, its files, which comes next and the one being written. */
interface UploadEntry {
  job: Job;
  readonly run: UploadRun;
  /** The index of the next file to receive; every file before it was written. */
  next: number;
  /** Bytes of the files written so far. */
  written: number;
  /** The file being written and how to stop it. */
  inFlight: { readonly index: number; readonly abort: () => void } | undefined;
  /** When a file last began, made progress or ended (or the upload started). */
  lastActivity: number;
  lastPublished: number;
}

export interface UploadJobsDeps {
  readonly events: EventPublisher;
  readonly clock: Clock;
}

/** Runs work on the coordinator's chain, after every request received before. */
export type Serial = <T>(work: () => Promise<T>) => Promise<T>;

/**
 * The upload jobs of the `JobCoordinator` (ADR-0029), its `uploads`. Every change runs on the
 * coordinator's chain (`serial`), so it never interleaves with a cancel or another job's change;
 * states are saved and published through its {@link JobSaver}. Progress is kept in memory and
 * published as `job.progress`, like a worker's; it is saved with the next status.
 */
export class UploadJobs implements UploadScheduler {
  readonly #deps: UploadJobsDeps;
  readonly #saver: JobSaver;
  readonly #serial: Serial;
  readonly #entries = new Map<JobId, UploadEntry>();

  readonly #held: () => boolean;

  constructor(deps: UploadJobsDeps, saver: JobSaver, serial: Serial, held: () => boolean = () => false) {
    this.#deps = deps;
    this.#saver = saver;
    this.#serial = serial;
    this.#held = held;
  }

  /** The upload's job as held in memory, if it runs. */
  current(id: JobId): Job | undefined {
    return this.#entries.get(id)?.job;
  }

  /** Uploads running now. */
  activeCount(): number {
    return this.#entries.size;
  }

  startUpload(job: Job, run: UploadRun): Promise<Result<Job, DomainError>> {
    return this.#serial(() => this.#start(job, run));
  }

  beginFile(id: JobId, ownerId: UserId, index: number, abort: () => void) {
    return this.#serial(() => this.#begin(id, ownerId, index, abort));
  }

  endFile(id: JobId, index: number, outcome: UploadFileOutcome): Promise<Result<Job, DomainError>> {
    return this.#serial(() => this.#endFile(id, index, outcome));
  }

  expireStalledUploads(idleBefore: number): Promise<Result<number, DomainError>> {
    return this.#serial(async () => ok(await this.#expireStalled(idleBefore)));
  }

  async #start(job: Job, run: UploadRun): Promise<Result<Job, DomainError>> {
    const known = this.#entries.get(job.id)?.job;
    if (known !== undefined) return ok(known);
    const stored = await this.#saver.load(job.id);
    if (stored.ok || stored.error.code !== "NOT_FOUND") return stored;
    if (job.kind !== "upload" || job.status !== "queued") {
      return err(
        domainError("INVALID_TRANSITION", "Only a new queued upload job can start", { jobId: job.id }),
      );
    }
    // A scheduled restart waits for running jobs; a new upload would only keep it waiting.
    if (this.#held()) {
      return err(domainError("CONFLICT", "fdash restarts soon; upload after the restart", { jobId: job.id }));
    }
    const running = await this.#saver.transitionAndSave(job, "running");
    if (!running.ok) return running;
    if (run.files.length === 0) return this.#settle(running.value, "succeeded");
    const now = this.#deps.clock.now();
    this.#entries.set(job.id, {
      job: running.value,
      run,
      next: 0,
      written: 0,
      inFlight: undefined,
      lastActivity: now,
      lastPublished: now,
    });
    return running;
  }

  async #begin(
    id: JobId,
    ownerId: UserId,
    index: number,
    abort: () => void,
  ): Promise<Result<UploadFileTicket, DomainError>> {
    const entry = this.#entries.get(id);
    if (entry === undefined || entry.job.ownerId !== ownerId) return this.#notRunning(id, ownerId, index);
    if (entry.job.status !== "running") {
      return err(domainError("INVALID_TRANSITION", "The upload is being cancelled", { jobId: id }));
    }
    if (index < entry.next) return ok({ kind: "received" });
    const file = entry.run.files[index];
    if (file === undefined || index > entry.next || entry.inFlight !== undefined) {
      return err(
        domainError("VALIDATION_ERROR", "The files of an upload are sent one after another, in order", {
          jobId: id,
          index,
          expected: entry.next,
        }),
      );
    }
    const name = file.path.at(-1);
    if (name === undefined)
      return err(domainError("VALIDATION_ERROR", "The file has no name", { jobId: id }));
    entry.inFlight = { index, abort };
    entry.lastActivity = this.#deps.clock.now();
    const dir = file.path.slice(0, -1).reduce((folder, segment) => folder.child(segment), entry.run.target);
    return ok({ kind: "write", dir, name, conflictPolicy: entry.run.conflictPolicy, size: file.size });
  }

  fileProgress(id: JobId, index: number, bytes: number): void {
    const entry = this.#entries.get(id);
    if (entry === undefined || entry.inFlight?.index !== index) return;
    const now = this.#deps.clock.now();
    entry.lastActivity = now;
    entry.job = { ...entry.job, progress: { ...entry.job.progress, bytesDone: entry.written + bytes } };
    if (now - entry.lastPublished >= UPLOAD_PROGRESS_INTERVAL_MS) this.#publishProgress(entry, now);
  }

  async #endFile(id: JobId, index: number, outcome: UploadFileOutcome): Promise<Result<Job, DomainError>> {
    const entry = this.#entries.get(id);
    if (entry === undefined || entry.inFlight?.index !== index) {
      return err(
        domainError("INVALID_TRANSITION", "This file of the upload is not being written", { jobId: id }),
      );
    }
    entry.inFlight = undefined;
    entry.lastActivity = this.#deps.clock.now();
    if (entry.job.status === "cancelling") return this.#end(entry, "cancelled");
    switch (outcome.kind) {
      case "clientGone":
        return this.#end(entry, "failed", uploadInterrupted("clientGone"));
      case "failed":
        return this.#end(entry, "failed", outcome.error);
      case "written":
        break;
    }
    entry.next += 1;
    entry.written += outcome.bytes;
    entry.job = {
      ...entry.job,
      progress: { ...entry.job.progress, bytesDone: entry.written, itemsDone: entry.next },
    };
    if (entry.next >= entry.run.files.length) return this.#end(entry, "succeeded");
    this.#publishProgress(entry, entry.lastActivity);
    return ok(entry.job);
  }

  /**
   * Cancels a running upload, or answers `undefined` when `id` is no upload this holds; called on
   * the chain by the coordinator's `cancel`. A file being written is aborted and the job ends
   * `cancelled` when its writing stops (its temporary file is removed first); without one it ends
   * at once.
   */
  async cancelOnChain(id: JobId): Promise<Result<void, DomainError> | undefined> {
    const entry = this.#entries.get(id);
    if (entry === undefined) return undefined;
    if (entry.job.status === "cancelling") return ok();
    const cancelling = await this.#saver.transitionAndSave(entry.job, "cancelling");
    if (!cancelling.ok) return cancelling;
    entry.job = cancelling.value;
    if (entry.inFlight !== undefined) {
      entry.inFlight.abort();
      return ok();
    }
    const ended = await this.#end(entry, "cancelled");
    return ended.ok ? ok() : ended;
  }

  async #expireStalled(idleBefore: number): Promise<number> {
    let expired = 0;
    for (const entry of [...this.#entries.values()]) {
      if (entry.inFlight !== undefined || entry.lastActivity >= idleBefore) continue;
      await this.#end(entry, "failed", uploadInterrupted("stalled"));
      expired += 1;
    }
    return expired;
  }

  async #end(entry: UploadEntry, to: "succeeded" | "failed" | "cancelled", error?: DomainError) {
    this.#entries.delete(entry.job.id);
    return this.#settle(entry.job, to, error);
  }

  async #settle(job: Job, to: "succeeded" | "failed" | "cancelled", error?: DomainError) {
    const ended = await this.#saver.settleAndRemember(job, to, error);
    return ended === undefined
      ? err(domainError("INVALID_TRANSITION", `The upload cannot end as '${to}'`, { jobId: job.id }))
      : ok(ended);
  }

  /** An upload this does not run: a file it received is answered again, any other is refused. */
  async #notRunning(
    id: JobId,
    ownerId: UserId,
    index: number,
  ): Promise<Result<UploadFileTicket, DomainError>> {
    const stored = await this.#saver.load(id);
    if (!stored.ok || stored.value.ownerId !== ownerId || stored.value.kind !== "upload") {
      return err(domainError("NOT_FOUND", "Upload not found", { jobId: id }));
    }
    if (index < stored.value.progress.itemsDone) return ok({ kind: "received" });
    return err(
      domainError("INVALID_TRANSITION", "The upload ended", { jobId: id, status: stored.value.status }),
    );
  }

  #publishProgress(entry: UploadEntry, now: number): void {
    entry.lastPublished = now;
    this.#deps.events.publish({
      type: "job.progress",
      jobId: entry.job.id,
      ownerId: entry.job.ownerId,
      progress: entry.job.progress,
    });
  }
}
