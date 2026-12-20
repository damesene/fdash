import type {
  JobAnswer,
  ManagedProcess,
  WorkerEvent,
  WorkerExitReason,
  WorkerHandle,
  WorkerStartRequest,
} from "@fdash/application";
import {
  COMPLETED_STEPS_PAGE_SIZE,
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
  type JobId,
  ok,
  operationTargets,
  type Result,
  type StepRef,
  type VfsPath,
} from "@fdash/domain";
import { errorFromDto, progressFromDto, questionFromDto, stepFromDto } from "../wire/job-event-dto.ts";
import { fromPathDto } from "../wire/path-dto.ts";
import { planToDto } from "../wire/plan-dto.ts";
import type { ForkWorkerPoolOptions } from "./worker-pool-options.ts";

/**
 * One job's worker process under supervision (brief 7.1, 7.3, 7.4): validates every message,
 * enforces the heartbeat timeout and the cancel escalation, pages completed steps on request, and
 * removes the partial files of steps not reported done when the worker ends without finishing.
 */
export class SupervisedWorker implements WorkerHandle {
  readonly #options: ForkWorkerPoolOptions;
  readonly #child: ManagedProcess;
  readonly #request: WorkerStartRequest;
  readonly #roots: readonly WorkerRoot[];
  readonly #listener: (event: WorkerEvent) => void;
  readonly #exited: Promise<void>;
  #resolveExited: () => void = () => undefined;
  #heartbeat: unknown;
  #escalation: unknown;
  /**
   * Partial files announced by `stepStarted` whose step has not been reported done, by step ref.
   * Steps are reported in batches, usually after later steps started, so a batch clears only the
   * partial files of its own steps (P-1). Bounded by the worker's batch size plus the running step.
   */
  readonly #partials = new Map<string, VfsPath>();
  #reason: WorkerExitReason | undefined;
  #result = false;
  #ready = false;
  /** Completed step refs not yet sent; the worker asks for them page by page (F-07). */
  #refs: Iterator<StepRef> | undefined;
  #nextRef: IteratorResult<StepRef> | undefined;
  #morePages = false;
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
    const version = announcedProtocolVersion(raw);
    if (version !== undefined && version !== WORKER_PROTOCOL_VERSION) {
      this.#incompatible(version);
      return;
    }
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
        if (this.#ready) {
          return err(domainError("PROTOCOL_ERROR", "The worker announced itself twice"));
        }
        this.#ready = true;
        this.#child.send({
          type: "start",
          protocolVersion: WORKER_PROTOCOL_VERSION,
          job: this.#workerJob(),
          heartbeatIntervalMs: this.#options.heartbeatIntervalMs,
        });
        return ok();
      case "heartbeat":
        return ok();
      case "nextCompletedSteps":
        if (!this.#morePages) {
          return err(
            domainError("PROTOCOL_ERROR", "The worker asked for completed steps it was not offered"),
          );
        }
        this.#child.send({ type: "completedSteps", ...this.#completedPage() });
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
        if (partial !== undefined) this.#partials.set(message.ref, partial.value);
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
        // A finished step leaves no partial file behind; steps not in this batch may still write.
        for (const step of steps) this.#partials.delete(step.ref);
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
        // The worker's fields never replace the server's own (a worker cannot forge `jobId`).
        this.#options.logger[message.level === "debug" ? "debug" : message.level](message.message, {
          ...(message.fields ?? {}),
          jobId: this.#jobId,
        });
        this.#listener({
          type: "log",
          entry: { ts: this.#options.timers.now(), level: message.level, message: message.message },
        });
        return ok();
      case "result":
        this.#result = true;
        // The worker reports its result after every step ended and removed its own partial file.
        this.#partials.clear();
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
    const { job } = this.#request;
    const plan = job.plan;
    if (plan === undefined) throw new Error("start() refuses jobs without a plan");
    const first = this.#completedPage();
    return {
      kind: "plan" as const,
      id: job.id,
      attempt: job.attempt,
      plan: planToDto(plan),
      roots: [...this.#roots],
      plugins: [],
      completedSteps: first.refs,
      ...(first.more ? { moreCompletedSteps: true } : {}),
      verifyCrossDeviceMoveWithChecksum: this.#options.verifyCrossDeviceMoveWithChecksum,
    };
  }

  /** The next page of completed step refs; `more` when another page follows. */
  #completedPage(): { refs: string[]; more: boolean } {
    this.#refs ??= this.#request.completedSteps.values();
    const refs: string[] = [];
    let next = this.#nextRef ?? this.#refs.next();
    while (!next.done && refs.length < COMPLETED_STEPS_PAGE_SIZE) {
      refs.push(next.value);
      next = this.#refs.next();
    }
    this.#nextRef = next;
    this.#morePages = next.done !== true;
    return { refs, more: this.#morePages };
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

  /**
   * A worker of another protocol version (G19): the job fails as incompatible instead of showing a
   * generic protocol error, and the worker is killed before it gets a job it cannot read.
   */
  #incompatible(version: unknown): void {
    this.#options.logger.error("The worker speaks another protocol version", {
      jobId: this.#jobId,
      workerVersion: JSON.stringify(version),
      serverVersion: WORKER_PROTOCOL_VERSION,
    });
    this.#result = true;
    this.#listener({
      type: "result",
      status: "failed",
      error: domainError("UNSUPPORTED", "Incompatible worker protocol", {
        reason: "incompatibleWorkerProtocol",
        workerVersion: JSON.stringify(version),
        serverVersion: WORKER_PROTOCOL_VERSION,
      }),
    });
    this.#reason ??= "protocolError";
    this.#child.kill("SIGKILL");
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
    // Every announced partial file whose step was not reported done: the running step's, and those
    // of steps finished but still waiting in the worker's batch (already renamed: NOT_FOUND).
    for (const partial of this.#partials.values()) {
      const provider = this.#options.roots.provider(partial.rootId);
      const removed = provider.ok ? await provider.value.remove(partial, { recursive: false }) : provider;
      if (!removed.ok && removed.error.code !== "NOT_FOUND") {
        this.#options.logger.warn("Cannot remove the partial file of a killed worker", {
          jobId: this.#jobId,
          code: removed.error.code,
        });
      }
    }
    this.#partials.clear();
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

/** The `protocolVersion` of a `ready` message, read before full validation (G19). */
function announcedProtocolVersion(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null) return undefined;
  const message = raw as { readonly type?: unknown; readonly protocolVersion?: unknown };
  return message.type === "ready" ? message.protocolVersion : undefined;
}
