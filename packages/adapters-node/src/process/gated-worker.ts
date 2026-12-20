import type { JobAnswer, WorkerEvent, WorkerHandle } from "@fdash/application";
import type { DomainError, Result } from "@fdash/domain";

/**
 * A job worker whose process starts only after `gate` (P-8): a job resumed while the cleanup worker
 * still removes its old partial files must not write partial files of the same names meanwhile.
 * Until the process exists, a cancel or a kill ends the job at once without starting it, with the
 * events a worker would send (`result` cancelled and `exited`, or `exited` alone).
 */
export class GatedWorker implements WorkerHandle {
  readonly #listener: (event: WorkerEvent) => void;
  #inner: WorkerHandle | undefined;
  #ended = false;

  constructor(
    gate: Promise<void>,
    spawn: () => Result<WorkerHandle, DomainError>,
    listener: (event: WorkerEvent) => void,
  ) {
    this.#listener = listener;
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
