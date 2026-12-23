import {
  type DomainError,
  domainError,
  err,
  type Job,
  type JobId,
  ok,
  type Result,
  type UserIdentity,
} from "@fdash-app/domain";
import type { CancellationSignal } from "../ports/cancellation-signal.ts";
import type { UploadFileOutcome, UploadScheduler } from "../ports/upload-scheduler.ts";
import type { ByteSource } from "../ports/vfs-provider.ts";
import type { JobDeps } from "./job-deps.ts";
import { ownJob } from "./job-queries.ts";
import type { UploadFile } from "./upload-file.ts";

type SendDeps = Pick<JobDeps, "jobs" | "access" | "scheduler"> & { readonly uploads: UploadScheduler };

/**
 * Receives file `index` of an upload job (ADR-0029): the coordinator says where it goes, the bytes
 * are streamed through {@link UploadFile} (a temporary name, renamed when complete, the size limit
 * and the access checks), and the job counts them. `request` is the HTTP request's signal: when
 * the browser goes away mid-file, the write stops, its temporary file is removed and the job fails
 * (`UPLOAD_INTERRUPTED`). Cancelling the job aborts the write the same way and ends it `cancelled`.
 * A file that was received already is answered again without writing (a repeated request).
 *
 * Exactly the size the job announced for the file must arrive: a request whose `contentLength`
 * says otherwise is refused before anything is written, and a stream that runs past it or ends
 * short of it is cut off (`VALIDATION_ERROR`, reason `sizeMismatch`); the job fails either way.
 */
export class SendUploadFile {
  readonly #deps: SendDeps;
  readonly #files: UploadFile;

  constructor(deps: SendDeps, files: UploadFile) {
    this.#deps = deps;
    this.#files = files;
  }

  async execute(
    identity: UserIdentity,
    id: JobId,
    index: number,
    data: ByteSource,
    request?: CancellationSignal,
    contentLength?: number,
  ): Promise<Result<Job, DomainError>> {
    const own = await ownJob(this.#deps, identity, id, "control");
    if (!own.ok) return own;
    const stop = new StopSignal();
    const ticket = await this.#deps.uploads.beginFile(id, identity.id, index, () => stop.fire());
    if (!ticket.ok) return ticket;
    if (ticket.value.kind === "received") return ok(own.value.job);
    const clientGone = () => stop.fire();
    request?.addEventListener("abort", clientGone, { once: true });
    if (request?.aborted === true) stop.fire();
    let bytes = 0;
    const counted = async function* (this: void, uploads: UploadScheduler): ByteSource {
      for await (const chunk of data) {
        bytes += chunk.byteLength;
        uploads.fileProgress(id, index, bytes);
        yield chunk;
      }
    };
    const { size } = ticket.value;
    const written =
      contentLength !== undefined && contentLength !== size
        ? err(
            domainError("VALIDATION_ERROR", "The request's length differs from the file's announced size", {
              reason: "sizeMismatch",
              expectedBytes: size,
            }),
          )
        : await this.#files.execute(identity, {
            dir: ticket.value.dir,
            name: ticket.value.name,
            data: counted(this.#deps.uploads),
            conflict: ticket.value.conflictPolicy === "ask" ? "fail" : ticket.value.conflictPolicy,
            signal: stop,
            expectedBytes: size,
          });
    request?.removeEventListener("abort", clientGone);
    const outcome: UploadFileOutcome = written.ok
      ? { kind: "written", bytes }
      : request?.aborted === true
        ? { kind: "clientGone" }
        : { kind: "failed", error: written.error };
    const ended = await this.#deps.uploads.endFile(id, index, outcome);
    if (!ended.ok) return ended;
    if (ended.value.status === "cancelled") {
      return err(domainError("CANCELLED", "The upload was cancelled", { jobId: id }));
    }
    return written.ok ? ended : written;
  }
}

/** A cancellation signal fired by the user's cancel or the browser going away, whichever is first. */
class StopSignal implements CancellationSignal {
  #aborted = false;
  readonly #listeners = new Set<() => void>();

  get aborted(): boolean {
    return this.#aborted;
  }

  addEventListener(_type: "abort", listener: () => void): void {
    this.#listeners.add(listener);
  }

  removeEventListener(_type: "abort", listener: () => void): void {
    this.#listeners.delete(listener);
  }

  fire(): void {
    if (this.#aborted) return;
    this.#aborted = true;
    for (const listener of [...this.#listeners]) listener();
  }
}
