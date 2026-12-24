import type { ManagedProcess } from "@fdash-app/application";
import type { ForkWorkerPoolOptions } from "./worker-pool-options.ts";

/**
 * How long a worker may take to end for a restart. Short, because the whole server waits for it:
 * enough to finish the current chunk and report the last steps.
 */
const RESTART_GRACE_MS = 2_000;

/**
 * How long a killed worker may take to be gone before the restart goes on without it. A process that
 * waits in the kernel, for a disk that does not answer, ends only when that wait does.
 */
const KILLED_GRACE_MS = 3_000;

type StopOptions = Pick<ForkWorkerPoolOptions, "timers" | "cancelGraceMs" | "killGraceMs">;

/**
 * Stops one worker (brief 7.4): asks it first, then ends its process group when it does not react.
 * `forced` hears that a cancelled worker had to be ended.
 */
export class WorkerStop {
  readonly #options: StopOptions;
  readonly #child: ManagedProcess;
  readonly #forced: () => void;
  #timer: unknown;
  #ended = false;

  constructor(options: StopOptions, child: ManagedProcess, forced: () => void) {
    this.#options = options;
    this.#child = child;
    this.#forced = forced;
  }

  /** The user cancelled: SIGTERM after the cancel grace period, SIGKILL after another. */
  cancel(reason: string): void {
    this.#child.send({ type: "cancel", reason });
    if (this.#timer !== undefined) return;
    this.#after(this.#options.cancelGraceMs, () => {
      this.#forced();
      this.#child.kill("SIGTERM");
      this.#after(this.#options.killGraceMs, () => this.#child.kill("SIGKILL"));
    });
  }

  /**
   * The server restarts: SIGKILL when the worker does not end soon, whatever ran before. Resolves
   * (with `false`: not ended) only when it is still there some time after that.
   */
  restart(): Promise<false> {
    this.#child.send({ type: "cancel", reason: "restart" });
    this.#clear();
    return new Promise((resolve) => {
      this.#after(RESTART_GRACE_MS, () => {
        this.#child.kill("SIGKILL");
        this.#after(KILLED_GRACE_MS, () => resolve(false));
      });
    });
  }

  /** The worker has exited. */
  end(): void {
    this.#ended = true;
    this.#clear();
  }

  #after(ms: number, action: () => void): void {
    this.#timer = this.#options.timers.setTimeout(() => {
      if (!this.#ended) action();
    }, ms);
  }

  #clear(): void {
    if (this.#timer !== undefined) this.#options.timers.clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}
