import type { Logger } from "@fdash-app/application";
import type { PoolTimers } from "./worker-pool-options.ts";

/** How long until the workers that do not end are looked for again. */
const RETRY_MS = 1_000;

export interface LeftoverWorkersOptions {
  readonly findOrphans?: (jobIds: ReadonlySet<string>) => Promise<readonly number[]>;
  readonly killPid?: (pid: number) => void;
  readonly timers: PoolTimers;
  readonly logger: Logger;
}

/**
 * The workers a previous run of the server left behind (brief 7.4). Startup kills them without
 * waiting. One that hangs in the kernel (a disk that does not answer) stays there although it was
 * killed, so its job, when it is resumed, waits until the worker is really gone: two workers must never
 * work on one job.
 */
export class LeftoverWorkers {
  readonly #options: LeftoverWorkersOptions;
  /** Jobs that may still have a worker: those looked at when any was found. */
  readonly #jobIds = new Set<string>();
  readonly #waits = new Map<string, Promise<void>>();
  readonly #seen = new Set<number>();

  constructor(options: LeftoverWorkersOptions) {
    this.#options = options;
  }

  /** Kills the leftover workers of these jobs. */
  async kill(jobIds: ReadonlySet<string>): Promise<void> {
    if (!(await this.#killAll(jobIds))) return;
    for (const id of jobIds) this.#jobIds.add(id);
  }

  /** Resolves when no worker of a previous run is left for the job; `undefined` when there was none. */
  gone(jobId: string): Promise<void> | undefined {
    if (!this.#jobIds.has(jobId)) return undefined;
    const waiting = this.#waits.get(jobId) ?? this.#untilGone(jobId);
    this.#waits.set(jobId, waiting);
    return waiting;
  }

  async #untilGone(jobId: string): Promise<void> {
    let told = false;
    while (await this.#killAll(new Set([jobId]))) {
      if (!told) {
        this.#options.logger.warn("A job waits for its worker from a previous run, which does not end", {
          jobId,
        });
      }
      told = true;
      await new Promise<void>((resolve) => void this.#options.timers.setTimeout(resolve, RETRY_MS));
    }
    this.#jobIds.delete(jobId);
    this.#waits.delete(jobId);
  }

  /** Whether any was there. */
  async #killAll(jobIds: ReadonlySet<string>): Promise<boolean> {
    const pids = (await this.#options.findOrphans?.(jobIds)) ?? [];
    for (const pid of pids) {
      if (!this.#seen.has(pid)) {
        this.#options.logger.warn("Killing a worker left over from a previous run", { pid });
      }
      this.#seen.add(pid);
      this.#options.killPid?.(pid);
    }
    return pids.length > 0;
  }
}
