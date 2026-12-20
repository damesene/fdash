import type {
  JobAnswer,
  Logger,
  ManagedProcess,
  ProcessLauncher,
  RootRegistry,
  WorkerEvent,
  WorkerExitReason,
  WorkerHandle,
  WorkerPool,
  WorkerStartRequest,
} from "@fdash/application";
import {
  WORKER_PROTOCOL_VERSION,
  type WorkerRoot,
  type WorkerToSupervisor,
  WorkerToSupervisorSchema,
} from "@fdash/contracts";
import {
  type DomainError,
  domainError,
  err,
  isPartialFileFor,
  type Job,
  type JobId,
  ok,
  operationSources,
  operationTargets,
  operationWrites,
  type Result,
  type StepRef,
  type VfsPath,
} from "@fdash/domain";
import { errorFromDto, progressFromDto, questionFromDto, stepFromDto } from "../wire/job-event-dto.ts";
import { fromPathDto } from "../wire/path-dto.ts";
import { planToDto } from "../wire/plan-dto.ts";
import { removePartialFiles } from "./orphan-cleanup.ts";

export interface PoolTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export interface ForkWorkerPoolOptions {
  readonly launcher: ProcessLauncher;
  /** The built worker entry (`apps/worker/dist/main.js`), injected by the composition root. */
  readonly workerEntry: string;
  /** Extra runtime flags, for example a resolution condition when running from sources. */
  readonly runtimeArgs?: readonly string[];
  /** Environment the worker gets; the server's environment is not inherited. */
  readonly env?: Readonly<Record<string, string>>;
  /** How a worker reaches a configured root (OS path and probed capabilities). */
  readonly describeRoot: (rootId: string) => WorkerRoot | undefined;
  /** Used to delete announced partial files of killed workers. */
  readonly roots: RootRegistry;
  readonly logger: Logger;
  readonly timers: PoolTimers;
  readonly heartbeatIntervalMs: number;
  readonly heartbeatTimeoutMs: number;
  readonly cancelGraceMs: number;
  /** After SIGTERM, how long until SIGKILL (brief 7.4: 3 s). */
  readonly killGraceMs: number;
  readonly verifyCrossDeviceMoveWithChecksum: boolean;
  /** Finds leftover workers of a previous server run; empty where the platform cannot tell. */
  readonly findOrphans?: (jobIds: ReadonlySet<string>) => Promise<readonly number[]>;
  readonly killPid?: (pid: number) => void;
}

/** Marks a worker's command line so orphans are found by job id, never by PID alone. */
export const WORKER_JOB_ARG = "--fdash-job=";

/**
 * Starts one worker process per job and supervises it (brief 7.1, 7.3, 7.4; ADR-0007): validates
 * every message, enforces the heartbeat timeout and the cancel escalation (cancel, SIGTERM after
 * the grace period, SIGKILL after another), and deletes the partial file of the step a killed
 * worker was in. Process mechanics only: no queueing, no status changes, no persistence.
 */
export class ForkWorkerPool implements WorkerPool {
  readonly #options: ForkWorkerPoolOptions;

  constructor(options: ForkWorkerPoolOptions) {
    this.#options = options;
  }

  start(
    request: WorkerStartRequest,
    listener: (event: WorkerEvent) => void,
  ): Result<WorkerHandle, DomainError> {
    const { job } = request;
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

  async cleanupOrphans(jobs: readonly Job[]): Promise<void> {
    if (jobs.length === 0) return;
    const ids = new Set<string>(jobs.map((job) => job.id));
    const pids = (await this.#options.findOrphans?.(ids)) ?? [];
    for (const pid of pids) {
      this.#options.logger.warn("Killing a worker left over from a previous run", { pid });
      this.#options.killPid?.(pid);
    }
    for (const job of jobs) {
      const removed = await removePartialFiles(this.#options.roots, job);
      if (removed > 0) {
        this.#options.logger.info("Removed partial files of an interrupted job", { jobId: job.id, removed });
      }
    }
  }
}

class SupervisedWorker implements WorkerHandle {
  readonly #options: ForkWorkerPoolOptions;
  readonly #child: ManagedProcess;
  readonly #request: WorkerStartRequest;
  readonly #roots: readonly WorkerRoot[];
  readonly #listener: (event: WorkerEvent) => void;
  readonly #exited: Promise<void>;
  #resolveExited: () => void = () => undefined;
  #heartbeat: unknown;
  #escalation: unknown;
  #partial: VfsPath | undefined;
  #reason: WorkerExitReason | undefined;
  #result = false;
  #ended = false;

  constructor(
    options: ForkWorkerPoolOptions,
    child: ManagedProcess,
    request: WorkerStartRequest,
    roots: readonly WorkerRoot[],
    listener: (event: WorkerEvent) => void,
  ) {
    this.#options = options;
    this.#child = child;
    this.#request = request;
    this.#roots = roots;
    this.#listener = listener;
    this.#exited = new Promise((resolve) => {
      this.#resolveExited = resolve;
    });
  }

  get #jobId(): JobId {
    return this.#request.job.id;
  }

  begin(): void {
    this.#child.onMessage((raw) => this.#onMessage(raw));
    this.#child.onExit((code, signal) => void this.#onExit(code, signal));
    this.#armHeartbeat();
  }

  cancel(reason: string): void {
    if (this.#ended) return;
    this.#child.send({ type: "cancel", reason });
    if (this.#escalation !== undefined) return;
    this.#escalation = this.#options.timers.setTimeout(() => {
      if (this.#ended) return;
      this.#reason ??= "killedAfterCancel";
      this.#child.kill("SIGTERM");
      this.#escalation = this.#options.timers.setTimeout(() => {
        if (!this.#ended) this.#child.kill("SIGKILL");
      }, this.#options.killGraceMs);
    }, this.#options.cancelGraceMs);
  }

  answer(answer: JobAnswer): void {
    if (this.#ended) return;
    this.#child.send({
      type: "answer",
      questionId: answer.questionId,
      resolution: answer.resolution,
      applyToAll: answer.applyToAll,
    });
  }

  async kill(): Promise<void> {
    if (!this.#ended) this.#child.kill("SIGKILL");
    await this.#exited;
  }

  #onMessage(raw: unknown): void {
    if (this.#ended) return;
    const parsed = WorkerToSupervisorSchema.safeParse(raw);
    if (!parsed.success) {
      this.#protocolError("The worker sent an invalid message");
      return;
    }
    this.#armHeartbeat();
    const handled = this.#handle(parsed.data);
    if (!handled.ok) this.#protocolError(handled.error.message);
  }

  #handle(message: WorkerToSupervisor): Result<void, DomainError> {
    switch (message.type) {
      case "ready":
        this.#child.send({
          type: "start",
          protocolVersion: WORKER_PROTOCOL_VERSION,
          job: this.#workerJob(),
          heartbeatIntervalMs: this.#options.heartbeatIntervalMs,
        });
        return ok();
      case "heartbeat":
        return ok();
      case "progress": {
        const progress = progressFromDto(message.progress);
        if (!progress.ok) return progress;
        this.#listener({ type: "progress", progress: progress.value });
        return ok();
      }
      case "stepStarted": {
        const current = message.current === undefined ? undefined : fromPathDto(message.current);
        if (current !== undefined && !current.ok) return current;
        const partial = message.partial === undefined ? undefined : this.#checkedPartial(message.partial);
        if (partial !== undefined && !partial.ok) return partial;
        this.#partial = partial?.value;
        this.#listener({
          type: "stepStarted",
          ref: message.ref as StepRef,
          ...(current === undefined ? {} : { current: current.value }),
        });
        return ok();
      }
      case "stepsDone": {
        const steps = [];
        for (const dto of message.steps) {
          const step = stepFromDto(dto);
          if (!step.ok) return step;
          steps.push(step.value);
        }
        // A finished step leaves no partial file behind.
        this.#partial = undefined;
        this.#listener({ type: "stepsDone", steps });
        return ok();
      }
      case "question": {
        const question = questionFromDto(message.question);
        if (!question.ok) return question;
        this.#listener({ type: "question", question: question.value });
        return ok();
      }
      case "log":
        this.#options.logger[message.level === "debug" ? "debug" : message.level](message.message, {
          jobId: this.#jobId,
          ...(message.fields ?? {}),
        });
        this.#listener({
          type: "log",
          entry: { ts: this.#options.timers.now(), level: message.level, message: message.message },
        });
        return ok();
      case "result":
        this.#result = true;
        this.#partial = undefined;
        this.#listener({
          type: "result",
          status: message.status,
          ...(message.result === undefined ? {} : { result: resultFromDto(message.result) }),
          ...(message.error === undefined ? {} : { error: errorFromDto(message.error) }),
        });
        return ok();
      case "partialFile":
      case "outputDone":
        return err(
          domainError("PROTOCOL_ERROR", "Plugin operation messages in a job without plugin operations"),
        );
    }
  }

  /** Only a partial file of this job in a root the plan writes to is ever deleted (brief 7.3). */
  #checkedPartial(dto: Parameters<typeof fromPathDto>[0]): Result<VfsPath, DomainError> {
    const path = fromPathDto(dto);
    if (!path.ok) return path;
    const writes = new Set(
      (this.#request.job.plan?.operations ?? []).flatMap((operation) =>
        operationTargets(operation).map((path) => path.rootKey),
      ),
    );
    if (
      !isPartialFileFor(path.value, this.#jobId) ||
      path.value.mount !== undefined ||
      !writes.has(path.value.rootKey)
    ) {
      return err(domainError("PROTOCOL_ERROR", "The worker announced a partial file it may not write"));
    }
    return ok(path.value);
  }

  #workerJob() {
    const { job, completedSteps } = this.#request;
    const plan = job.plan;
    if (plan === undefined) throw new Error("start() refuses jobs without a plan");
    return {
      kind: "plan" as const,
      id: job.id,
      attempt: job.attempt,
      plan: planToDto(plan),
      roots: [...this.#roots],
      plugins: [],
      completedSteps: [...completedSteps],
      verifyCrossDeviceMoveWithChecksum: this.#options.verifyCrossDeviceMoveWithChecksum,
    };
  }

  #armHeartbeat(): void {
    if (this.#heartbeat !== undefined) this.#options.timers.clearTimeout(this.#heartbeat);
    this.#heartbeat = this.#options.timers.setTimeout(() => {
      if (this.#ended) return;
      this.#options.logger.warn("A worker stopped responding; killing it", { jobId: this.#jobId });
      this.#reason ??= "unresponsive";
      this.#child.kill("SIGKILL");
    }, this.#options.heartbeatTimeoutMs);
  }

  #protocolError(message: string): void {
    this.#options.logger.error(message, { jobId: this.#jobId });
    this.#reason ??= "protocolError";
    this.#child.kill("SIGKILL");
  }

  async #onExit(exitCode: number | null, signal: string | null): Promise<void> {
    if (this.#ended) return;
    this.#ended = true;
    for (const timer of [this.#heartbeat, this.#escalation]) {
      if (timer !== undefined) this.#options.timers.clearTimeout(timer);
    }
    const partial = this.#partial;
    if (partial !== undefined) {
      const provider = this.#options.roots.provider(partial.rootId);
      const removed = provider.ok ? await provider.value.remove(partial, { recursive: false }) : provider;
      if (!removed.ok && removed.error.code !== "NOT_FOUND") {
        this.#options.logger.warn("Cannot remove the partial file of a killed worker", {
          jobId: this.#jobId,
          code: removed.error.code,
        });
      }
    }
    const reason: WorkerExitReason = this.#reason ?? (this.#result ? "completed" : "crashed");
    this.#listener({ type: "exited", reason, exitCode, signal });
    this.#resolveExited();
  }
}

function resultFromDto(dto: { itemsSkipped?: number | undefined; warnings?: string[] | undefined }) {
  return {
    ...(dto.itemsSkipped === undefined ? {} : { itemsSkipped: dto.itemsSkipped }),
    ...(dto.warnings === undefined ? {} : { warnings: dto.warnings }),
  };
}

function rootIdsOf(job: Job): string[] {
  return (job.plan?.operations ?? []).flatMap((operation) =>
    [...operationSources(operation), ...operationWrites(operation)].map((path) => path.rootId),
  );
}
