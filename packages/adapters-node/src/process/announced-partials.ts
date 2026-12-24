import type { Logger, RootRegistry } from "@fdash-app/application";
import type { VfsPathDto } from "@fdash-app/contracts";
import { fromPathDto } from "@fdash-app/core-api/wire";
import {
  type DomainError,
  domainError,
  err,
  isPartialFileFor,
  type Job,
  ok,
  operationTargets,
  type Result,
  type VfsPath,
} from "@fdash-app/domain";
import type { PoolTimers } from "./worker-pool-options.ts";

/** How long the end of a job waits for the removal; a working disk needs a fraction of it. */
export const REMOVAL_LIMIT_MS = 10_000;

/**
 * Pauses before the next tries to remove a file. On Windows another program (a virus scanner, a
 * search index) may hold one for a moment, and nobody would remove it before the next start.
 */
const RETRY_DELAYS_MS = [50, 100, 200, 400, 800];

type Timers = Pick<PoolTimers, "setTimeout" | "clearTimeout">;

/**
 * Partial files a job's worker announced by `stepStarted` whose step has not been reported done,
 * by step ref (brief 7.3, 7.4). Steps are reported in batches, usually after later steps started,
 * so a batch clears only the partial files of its own steps (P-1). Bounded by the worker's batch
 * size plus the running step and the folders an operation tried to mark. Only a partial file of this
 * job in a root the plan writes to is ever accepted, so a worker can never make the supervisor
 * delete anything else.
 */
export class AnnouncedPartials {
  readonly #job: Job;
  readonly #partials = new Map<string, VfsPath>();

  constructor(job: Job) {
    this.#job = job;
  }

  /** Records the partial file of step `ref`; `PROTOCOL_ERROR` when the worker may not write it. */
  announce(ref: string, dto: VfsPathDto): Result<void, DomainError> {
    const path = fromPathDto(dto);
    if (!path.ok) return path;
    const writes = new Set(
      (this.#job.plan?.operations ?? []).flatMap((operation) =>
        operationTargets(operation).map((target) => target.rootKey),
      ),
    );
    if (
      !isPartialFileFor(path.value, this.#job.id) ||
      path.value.mount !== undefined ||
      !writes.has(path.value.rootKey)
    ) {
      return err(domainError("PROTOCOL_ERROR", "The worker announced a partial file it may not write"));
    }
    this.#partials.set(ref, path.value);
    return ok();
  }

  /** A finished step leaves no partial file behind. */
  done(ref: string): void {
    this.#partials.delete(ref);
  }

  /** Forgets every partial file: the worker removed its own before it reported its result. */
  clear(): void {
    this.#partials.clear();
  }

  /**
   * Removes every partial file still recorded (the running step's, and those of steps finished but
   * still waiting in the worker's batch, already renamed: `NOT_FOUND`) after the worker ended.
   * A disk that hangs, often why the worker was killed, does not answer this either: after a while
   * the job ends without it, so the user can retry it. A file that is only held for a moment is tried
   * again. Answers the files that may still be there: the
   * removal goes on when the disk is back, but this process may be gone by then.
   */
  async removeAll(roots: RootRegistry, logger: Logger, timers: Timers): Promise<readonly VfsPath[]> {
    let timer: unknown;
    const late = new Promise<"late">((resolve) => {
      timer = timers.setTimeout(() => resolve("late"), REMOVAL_LIMIT_MS);
    });
    const ended = await Promise.race([this.#removeAll(roots, logger, timers), late]);
    timers.clearTimeout(timer);
    if (ended === "late") {
      logger.warn("The disk does not answer; partial files of a killed worker may stay for now", {
        jobId: this.#job.id,
      });
    }
    return [...this.#partials.values()];
  }

  async #removeAll(roots: RootRegistry, logger: Logger, timers: Timers): Promise<void> {
    let codes = await this.#removeOnce(roots);
    for (const ms of RETRY_DELAYS_MS) {
      if (codes.length === 0) return;
      await new Promise<void>((resolve) => timers.setTimeout(resolve, ms));
      codes = await this.#removeOnce(roots);
    }
    for (const code of codes) {
      logger.warn("Cannot remove the partial file of a killed worker", { jobId: this.#job.id, code });
    }
  }

  /** Tries each file once; answers why the others stay. */
  async #removeOnce(roots: RootRegistry): Promise<readonly string[]> {
    const codes: string[] = [];
    for (const [ref, partial] of [...this.#partials]) {
      const provider = roots.provider(partial.rootId);
      const removed = provider.ok ? await provider.value.remove(partial, { recursive: false }) : provider;
      if (removed.ok || removed.error.code === "NOT_FOUND") this.#partials.delete(ref);
      else codes.push(removed.error.code);
    }
    return codes;
  }
}
