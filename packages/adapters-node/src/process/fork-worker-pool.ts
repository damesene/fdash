import type {
  LeftFiles,
  ManagedProcess,
  WorkerEvent,
  WorkerHandle,
  WorkerPool,
  WorkerStartRequest,
} from "@fdash-app/application";
import type { WorkerRoot } from "@fdash-app/contracts";
import { toPathDto } from "@fdash-app/core-api/wire";
import {
  type DomainError,
  domainError,
  err,
  type Job,
  type JobId,
  ok,
  operationSources,
  operationWrites,
  type Result,
} from "@fdash-app/domain";
import { runCleanupWorker } from "./cleanup-worker.ts";
import { GatedWorker } from "./gated-worker.ts";
import { LeftoverWorkers } from "./leftover-workers.ts";
import { type PartialFilePlace, partialFilePlaces } from "./orphan-cleanup.ts";
import { SupervisedWorker } from "./supervised-worker.ts";
import type { ForkWorkerPoolOptions } from "./worker-pool-options.ts";

/** Longest interval between a worker's heartbeats. */
const MAX_HEARTBEAT_INTERVAL_MS = 2_000;

/**
 * The heartbeat interval for a heartbeat timeout (P-9): at least three heartbeats fit into the
 * timeout, so a worker that waits for an answer (and sends only heartbeats) is never killed as
 * unresponsive, whatever timeout the configuration sets.
 */
export function heartbeatIntervalFor(timeoutMs: number): number {
  return Math.max(1, Math.min(MAX_HEARTBEAT_INTERVAL_MS, Math.floor(timeoutMs / 3)));
}

/**
 * How long the startup cleanup worker may run (R-B1): ample for walking the trees of the
 * interrupted jobs (at most 100,000 entries each), short enough that a walk stuck on a hung mount
 * does not hold the resumed jobs for long.
 */
export const DEFAULT_CLEANUP_TIME_LIMIT_MS = 5 * 60_000;

/** Marks a worker's command line so orphans are found by job id, never by PID alone. */
export const WORKER_JOB_ARG = "--fdash-job=";

/**
 * Starts one worker process per job and supervises it (brief 7.1, 7.3, 7.4; ADR-0007): validates
 * every message, enforces the heartbeat timeout and the cancel escalation (cancel, SIGTERM after
 * the grace period, SIGKILL after another), and deletes the partial files of the steps a killed
 * worker had not finished (`SupervisedWorker`). Startup recovery kills leftover workers and runs
 * the partial-file cleanup in a worker process. Process mechanics only: no queueing, no status
 * changes, no persistence.
 */
export class ForkWorkerPool implements WorkerPool {
  readonly #options: ForkWorkerPoolOptions;
  readonly #leftovers: LeftoverWorkers;
  /** The running startup cleanup worker and the jobs it cleans (P-8). */
  #cleanup: { readonly jobIds: ReadonlySet<string>; readonly done: Promise<unknown> } | undefined;

  constructor(options: ForkWorkerPoolOptions) {
    this.#options = options;
    this.#leftovers = new LeftoverWorkers(options);
  }

  start(
    request: WorkerStartRequest,
    listener: (event: WorkerEvent) => void,
  ): Result<WorkerHandle, DomainError> {
    const { job } = request;
    if (job.kind === "pluginTask") return this.#startPluginTask(request, listener);
    if (job.kind === "download") return this.#startDownload(request, listener);
    if (job.plan === undefined) {
      return err(domainError("UNSUPPORTED", "Only plan jobs run in workers yet", { jobId: job.id }));
    }
    const roots: WorkerRoot[] = [];
    for (const rootId of new Set(rootIdsOf(job))) {
      const root = this.#options.describeRoot(rootId);
      if (root === undefined) {
        return err(domainError("NOT_FOUND", `Unknown root '${rootId}'`, { jobId: job.id, rootId }));
      }
      roots.push(root);
    }
    return this.#spawn(request, roots, listener);
  }

  /**
   * A plugin task (ADR-0024): the worker gets the roots the task may read, never as writable, and
   * starts the plugin's code in a sandbox process of its own.
   */
  #startPluginTask(
    request: WorkerStartRequest,
    listener: (event: WorkerEvent) => void,
  ): Result<WorkerHandle, DomainError> {
    const { job, pluginTask } = request;
    if (pluginTask === undefined || this.#options.pluginTasks === undefined || job.task === undefined) {
      return err(domainError("UNSUPPORTED", "This fdash does not run plugin tasks", { jobId: job.id }));
    }
    const roots: WorkerRoot[] = [];
    for (const rootId of pluginTask.readableRoots) {
      const root = this.#options.describeRoot(rootId);
      if (root !== undefined)
        roots.push({ ...root, capabilities: { ...root.capabilities, writable: false } });
    }
    return this.#spawn(request, roots, listener);
  }

  /**
   * A download (ADR-0033): the worker gets the roots of the items it packs, never as writable (it
   * writes nothing), and runs the plugin operation in a sandbox process of its own.
   */
  #startDownload(
    request: WorkerStartRequest,
    listener: (event: WorkerEvent) => void,
  ): Result<WorkerHandle, DomainError> {
    const { job, download } = request;
    if (download === undefined || this.#options.pluginTasks === undefined) {
      return err(domainError("UNSUPPORTED", "This fdash does not run downloads", { jobId: job.id }));
    }
    const roots: WorkerRoot[] = [];
    for (const rootId of new Set(download.run.sources.map((source) => source.rootId))) {
      const root = this.#options.describeRoot(rootId);
      if (root === undefined) {
        return err(domainError("NOT_FOUND", `Unknown root '${rootId}'`, { jobId: job.id, rootId }));
      }
      roots.push({ ...root, capabilities: { ...root.capabilities, writable: false } });
    }
    return this.#spawn(request, roots, listener);
  }

  /** What a job has to wait for before its worker may start; `undefined` when nothing. */
  #gate(jobId: JobId): Promise<unknown> | undefined {
    const waits = [
      this.#cleanup?.jobIds.has(jobId) === true ? this.#cleanup.done : undefined,
      this.#leftovers.gone(jobId),
    ].filter((wait) => wait !== undefined);
    return waits.length === 0 ? undefined : Promise.all(waits);
  }

  /**
   * Startup recovery (brief 7.4): kills leftover workers of the interrupted jobs at once (a cheap
   * `/proc` lookup), then removes their partial files in a cleanup worker that runs while the server
   * already listens (P-8): the server does no tree walk itself (principle 3, brief 14 item 9). A job
   * resumed meanwhile starts its worker only after the cleanup worker ended, or after its time limit
   * passed (R-B1), and when its leftover worker is gone ({@link LeftoverWorkers}).
   */
  async cleanupOrphans(jobs: readonly Job[]): Promise<void> {
    if (jobs.length === 0) return;
    const ids = new Set<string>(jobs.map((job) => job.id));
    await this.#leftovers.kill(ids);
    const work = jobs
      .map((job) => ({ jobId: job.id, places: partialFilePlaces(job) }))
      .filter((entry) => entry.places.length > 0);
    const done = this.#removePartials("cleanup", work);
    if (done === undefined) return;
    const cleanup = { jobIds: new Set<string>(work.map((entry) => entry.jobId)), done };
    this.#cleanup = cleanup;
    void done.then(() => {
      if (this.#cleanup === cleanup) this.#cleanup = undefined;
    });
  }

  /** In a worker of its own, so a disk that still hangs holds up no resumed job. */
  async removeLeftFiles(left: readonly LeftFiles[]): Promise<boolean> {
    const work = left.map(({ jobId, files }) => ({
      jobId,
      places: files.flatMap((file) => {
        const dir = file.parent();
        return dir === undefined ? [] : [{ dir, deep: false }];
      }),
    }));
    return (await this.#removePartials("cleanup-left", work)) ?? false;
  }

  /** Removes partial files in a cleanup worker; `undefined` when there is nothing it could reach. */
  #removePartials(
    name: string,
    work: readonly { readonly jobId: JobId; readonly places: readonly PartialFilePlace[] }[],
  ): Promise<boolean> | undefined {
    const roots = [...new Set(work.flatMap((entry) => entry.places.map((place) => place.dir.rootId)))]
      .map((rootId) => this.#options.describeRoot(rootId))
      .filter((root) => root !== undefined);
    if (roots.length === 0) return undefined;
    return runCleanupWorker(
      {
        ...this.#options,
        jobArg: WORKER_JOB_ARG,
        timeLimitMs: this.#options.cleanupTimeLimitMs ?? DEFAULT_CLEANUP_TIME_LIMIT_MS,
      },
      {
        kind: "cleanup",
        id: `${name}-${this.#options.timers.now()}`,
        attempt: 1,
        roots,
        jobs: work.map((entry) => ({
          jobId: entry.jobId,
          places: entry.places.map((place) => ({ dir: toPathDto(place.dir), deep: place.deep })),
        })),
      },
    );
  }

  /** Resolves when the startup cleanup worker has ended (for tests and orderly shutdown). */
  async cleanupDone(): Promise<void> {
    await this.#cleanup?.done;
  }

  #spawn(
    request: WorkerStartRequest,
    roots: readonly WorkerRoot[],
    listener: (event: WorkerEvent) => void,
  ): Result<WorkerHandle, DomainError> {
    const gate = this.#gate(request.job.id);
    if (gate === undefined) return this.#spawnNow(request, roots, listener);
    return ok(new GatedWorker(gate, () => this.#spawnNow(request, roots, listener), listener));
  }

  #spawnNow(
    request: WorkerStartRequest,
    roots: readonly WorkerRoot[],
    listener: (event: WorkerEvent) => void,
  ): Result<WorkerHandle, DomainError> {
    const { job } = request;
    let child: ManagedProcess;
    try {
      child = this.#options.launcher.spawn({
        entry: this.#options.workerEntry,
        args: [`${WORKER_JOB_ARG}${job.id}`],
        ...(this.#options.runtimeArgs === undefined ? {} : { runtimeArgs: this.#options.runtimeArgs }),
        ...(this.#options.env === undefined ? {} : { env: this.#options.env }),
      });
    } catch (error) {
      return err(
        domainError("IO_ERROR", "The worker could not be started", { jobId: job.id, reason: String(error) }),
      );
    }
    const supervised = new SupervisedWorker(this.#options, child, request, roots, listener);
    supervised.begin();
    return ok(supervised);
  }
}

function rootIdsOf(job: Job): string[] {
  return (job.plan?.operations ?? []).flatMap((operation) =>
    [...operationSources(operation), ...operationWrites(operation)].map((path) => path.rootId),
  );
}
