import type { JobAnswer, WorkerEvent, WorkerHandle } from "@fdash-app/application";
import type { DomainError, JobProgress, Result } from "@fdash-app/domain";
import type { LeftoverWorkers } from "./leftover-workers.ts";

const WAITING_PROGRESS: JobProgress = { phase: "scanning", waiting: true, bytesDone: 0, itemsDone: 0 };

/**
 * A job worker whose process starts only after `gate` (P-8): a job resumed while the cleanup worker
 * still removes its old partial files must not write partial files of the same names meanwhile, and
 * none starts beside its worker from a previous run ({@link LeftoverWorkers}).
 * Until the process exists, a cancel or a kill ends the job at once without starting it, with the
 * events a worker would send (`result` cancelled and `exited`, or `exited` alone). Meanwhile the job
 * reports progress with `waiting` set, so a client shows it waits instead of a stalled scan (R-B1).
 */
export class GatedWorker implements WorkerHandle {
  readonly #listener: (event: WorkerEvent) => void;
  #inner: WorkerHandle | undefined;
  #ended = false;

  constructor(
    gate: Promise<unknown>,
    spawn: () => Result<WorkerHandle, DomainError>,
    listener: (event: WorkerEvent) => void,
  ) {
    this.#listener = listener;
    // Events never arrive inside the caller's own call, like a worker's.
    void Promise.resolve().then(() => {
      if (this.#ended || this.#inner !== undefined) return;
      this.#listener({ type: "progress", progress: WAITING_PROGRESS });
    });
    void gate.then(() => {
      if (this.#ended) return;
      const started = spawn();
      if (!started.ok) {
        this.#end({ type: "result", status: "failed", error: started.error }, "crashed");
        return;
      }
      this.#inner = started.value;
    });
  }

  cancel(reason: string): void {
    if (this.#inner !== undefined) {
      this.#inner.cancel(reason);
      return;
    }
    if (this.#ended) return;
    this.#ended = true;
    // Events never arrive inside the caller's own call, like a worker's.
    void Promise.resolve().then(() => this.#emit({ type: "result", status: "cancelled" }, "completed"));
  }

  answer(answer: JobAnswer): void {
    this.#inner?.answer(answer);
  }

  intentsRecorded(batch: number): void {
    this.#inner?.intentsRecorded(batch);
  }

  /** Nothing runs before the gate opens, so ending at once loses nothing. */
  async stop(): Promise<boolean> {
    if (this.#inner !== undefined) return this.#inner.stop();
    await this.kill();
    return true;
  }

  async kill(): Promise<void> {
    if (this.#inner !== undefined) return this.#inner.kill();
    if (this.#ended) return;
    this.#ended = true;
    await Promise.resolve();
    this.#emit(undefined, "crashed");
  }

  #end(result: Extract<WorkerEvent, { type: "result" }>, reason: "completed" | "crashed"): void {
    this.#ended = true;
    this.#emit(result, reason);
  }

  #emit(result: Extract<WorkerEvent, { type: "result" }> | undefined, reason: "completed" | "crashed"): void {
    if (result !== undefined) this.#listener(result);
    this.#listener({ type: "exited", reason, exitCode: null, signal: null });
  }
}
