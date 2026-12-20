import {
  errorToDto,
  fromPathDto,
  type PartialFilePlace,
  planFromDto,
  progressToDto,
  questionToDto,
  removePartialFiles,
  stepToDto,
  toPathDto,
} from "@fdash/adapters-node";
import type { JobAnswer, MessageTransport, RootRegistry } from "@fdash/application";
import {
  incompatibleWorkerProtocolDetails,
  type SupervisorToWorker,
  SupervisorToWorkerSchema,
  WORKER_PROTOCOL_VERSION,
  type WorkerJob,
  type WorkerRoot,
  type WorkerStep,
  type WorkerToSupervisor,
} from "@fdash/contracts";
import { domainError, type JobId, type JobResult, type StepRef } from "@fdash/domain";
import { executePlan } from "./executor/plan-executor.ts";
import type { ExecutionOutcome, ExecutionReporter } from "./executor/types.ts";

/** How the worker process ends; the entry point maps this to the process exit. */
export type WorkerExit = (code: number) => void;

/** Exit codes the WorkerPool interprets (brief 7.3). */
export const WORKER_EXIT_CODES = { completed: 0, supervisorGone: 0, protocolError: 70 } as const;

export interface WorkerTimers {
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
  now(): number;
}

export interface WorkerRuntimeOptions {
  readonly channel: MessageTransport;
  readonly exit: WorkerExit;
  readonly timers: WorkerTimers;
  /** Builds the roots a plan job touches from the supervisor's description (local disks in v1). */
  readonly roots: (roots: readonly WorkerRoot[]) => RootRegistry;
}

/** Completed steps are sent in batches: when this many are waiting, or every flush interval. */
const STEP_BATCH_SIZE = 64;
const STEP_FLUSH_INTERVAL_MS = 500;

/**
 * Runs inside a worker process (brief 7.1, 7.3): announces readiness, validates every message
 * from the supervisor, sends heartbeats while a job runs, executes a plan job and reports
 * progress, steps in batches, questions and the result. It exits when the supervisor disconnects,
 * so an orphaned worker never keeps working. It talks to the supervisor only through a
 * `MessageTransport`.
 */
export class WorkerRuntime {
  readonly #options: WorkerRuntimeOptions;
  readonly #abort = new AbortController();
  readonly #pending = new Map<string, (answer: JobAnswer | undefined) => void>();
  #steps: WorkerStep[] = [];
  #timers: unknown[] = [];
  #questions = 0;
  #started = false;
  /** A plan job waiting for further pages of completed step refs before it runs (F-07). */
  #awaitingSteps: { readonly job: WorkerJob; readonly refs: Set<StepRef> } | undefined;
  #finished = false;

  constructor(options: WorkerRuntimeOptions) {
    this.#options = options;
  }

  start(): void {
    this.#options.channel.onDisconnect(() => {
      this.#abort.abort();
      this.#finish(WORKER_EXIT_CODES.supervisorGone);
    });
    this.#options.channel.onMessage((raw) => this.#handle(raw));
    this.#send({ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION });
  }

  #handle(raw: unknown): void {
    const version = startProtocolVersion(raw);
    if (version !== undefined && version !== WORKER_PROTOCOL_VERSION) {
      // G19: say why, so the job fails as incompatible and not as a crash.
      this.#send({
        type: "result",
        status: "failed",
        error: errorToDto(
          domainError(
            "UNSUPPORTED",
            "Incompatible worker protocol",
            incompatibleWorkerProtocolDetails({ worker: WORKER_PROTOCOL_VERSION, server: version }),
          ),
        ),
      });
      this.#finish(WORKER_EXIT_CODES.protocolError);
      return;
    }
    const parsed = SupervisorToWorkerSchema.safeParse(raw);
    if (!parsed.success) {
      this.#send({ type: "log", level: "error", message: "Invalid message from supervisor" });
      this.#finish(WORKER_EXIT_CODES.protocolError);
      return;
    }
    this.#dispatch(parsed.data);
  }

  #dispatch(message: SupervisorToWorker): void {
    switch (message.type) {
      case "start":
        if (this.#started) {
          this.#send({ type: "log", level: "error", message: "A second start message" });
          this.#finish(WORKER_EXIT_CODES.protocolError);
          return;
        }
        this.#started = true;
        this.#every(message.heartbeatIntervalMs, () =>
          this.#send({ type: "heartbeat", ts: this.#options.timers.now() }),
        );
        this.#every(STEP_FLUSH_INTERVAL_MS, () => this.#flushSteps());
        if (message.job.kind === "plan" && message.job.moreCompletedSteps === true) {
          this.#awaitingSteps = { job: message.job, refs: new Set(message.job.completedSteps as StepRef[]) };
          this.#send({ type: "nextCompletedSteps" });
          return;
        }
        void this.#run(message.job, completedOf(message.job));
        return;
      case "completedSteps": {
        const awaiting = this.#awaitingSteps;
        if (awaiting === undefined) {
          this.#send({ type: "log", level: "error", message: "Completed steps that were not asked for" });
          this.#finish(WORKER_EXIT_CODES.protocolError);
          return;
        }
        for (const ref of message.refs) awaiting.refs.add(ref as StepRef);
        if (message.more) {
          this.#send({ type: "nextCompletedSteps" });
          return;
        }
        this.#awaitingSteps = undefined;
        void this.#run(awaiting.job, awaiting.refs);
        return;
      }
      case "cancel":
        this.#abort.abort();
        for (const resolve of this.#pending.values()) resolve(undefined);
        this.#pending.clear();
        if (!this.#started || this.#awaitingSteps !== undefined) {
          // Not executing yet (no job, or still receiving completed steps): nothing to undo.
          this.#awaitingSteps = undefined;
          this.#send({ type: "result", status: "cancelled" });
          this.#finish(WORKER_EXIT_CODES.completed);
        }
        return;
      case "answer": {
        const resolve = this.#pending.get(message.questionId);
        // An answer to a question no longer asked (it raced a cancel) is ignored.
        if (resolve === undefined) return;
        this.#pending.delete(message.questionId);
        resolve({
          questionId: message.questionId,
          resolution: message.resolution,
          applyToAll: message.applyToAll,
        });
        return;
      }
    }
  }

  async #run(job: WorkerJob, completed: ReadonlySet<StepRef>): Promise<void> {
    const outcome = await this.#execute(job, completed);
    this.#flushSteps();
    this.#send({
      type: "result",
      status: outcome.status,
      ...(resultToDto(outcome.result) ?? {}),
      ...(outcome.status === "failed" ? { error: errorToDto(outcome.error) } : {}),
    });
    this.#finish(WORKER_EXIT_CODES.completed);
  }

  async #execute(job: WorkerJob, completed: ReadonlySet<StepRef>): Promise<ExecutionOutcome> {
    if (job.kind === "cleanup") return this.#cleanup(job);
    if (job.kind === "pluginTask") {
      return {
        status: "failed",
        result: {},
        error: domainError("UNSUPPORTED", "Plugin tasks need plugins, which this build does not run yet"),
      };
    }
    const plan = planFromDto(job.plan);
    if (!plan.ok) return { status: "failed", result: {}, error: plan.error };
    try {
      return await executePlan({
        jobId: job.id as JobId,
        plan: plan.value,
        roots: this.#options.roots(job.roots),
        completedSteps: completed,
        signal: this.#abort.signal,
        reporter: this.#reporter(),
        clock: { now: () => this.#options.timers.now() },
        verifyChecksum: job.verifyCrossDeviceMoveWithChecksum,
      });
    } catch (error) {
      // A bug: report it as a failure instead of dying silently, so the job shows why.
      return {
        status: "failed",
        result: {},
        error: domainError("IO_ERROR", "The worker failed unexpectedly", { reason: String(error) }),
      };
    }
  }

  /** Removes partial files of interrupted jobs (P-8); stops between jobs when cancelled. */
  async #cleanup(job: Extract<WorkerJob, { kind: "cleanup" }>): Promise<ExecutionOutcome> {
    const roots = this.#options.roots(job.roots);
    for (const entry of job.jobs) {
      if (this.#abort.signal.aborted) return { status: "cancelled", result: {} };
      const places: PartialFilePlace[] = [];
      for (const place of entry.places) {
        const dir = fromPathDto(place.dir);
        if (dir.ok) places.push({ dir: dir.value, deep: place.deep });
      }
      const removed = await removePartialFiles(roots, entry.jobId as JobId, places);
      if (removed > 0) {
        this.#send({
          type: "log",
          level: "info",
          message: "Removed partial files of an interrupted job",
          fields: { interruptedJobId: entry.jobId, removed },
        });
      }
    }
    return { status: "succeeded", result: {} };
  }

  #reporter(): ExecutionReporter {
    return {
      progress: (progress) => this.#send({ type: "progress", progress: progressToDto(progress) }),
      stepStarted: (ref, current, partial) =>
        this.#send({
          type: "stepStarted",
          ref,
          ...(current === undefined ? {} : { current: toPathDto(current) }),
          ...(partial === undefined ? {} : { partial: toPathDto(partial) }),
        }),
      stepDone: (step) => {
        this.#steps.push(stepToDto(step));
        if (this.#steps.length >= STEP_BATCH_SIZE) this.#flushSteps();
      },
      ask: (question) => {
        if (this.#abort.signal.aborted) return Promise.resolve(undefined);
        this.#questions += 1;
        const questionId = `q${this.#questions}`;
        // Steps done so far are saved before the job waits for the user.
        this.#flushSteps();
        return new Promise((resolve) => {
          this.#pending.set(questionId, resolve);
          this.#send({ type: "question", question: questionToDto({ ...question, questionId }) });
        });
      },
      warn: (message, fields) =>
        this.#send({
          type: "log",
          level: "warn",
          message,
          ...(fields === undefined ? {} : { fields: { ...fields } }),
        }),
    };
  }

  #flushSteps(): void {
    if (this.#steps.length === 0) return;
    const [first, ...rest] = this.#steps;
    this.#steps = [];
    if (first !== undefined) this.#send({ type: "stepsDone", steps: [first, ...rest] });
  }

  #every(ms: number, callback: () => void): void {
    this.#timers.push(this.#options.timers.setInterval(callback, ms));
  }

  #send(message: WorkerToSupervisor): void {
    this.#options.channel.send(message);
  }

  #finish(code: number): void {
    if (this.#finished) return;
    this.#finished = true;
    for (const handle of this.#timers) this.#options.timers.clearInterval(handle);
    this.#options.exit(code);
  }
}

function completedOf(job: WorkerJob): ReadonlySet<StepRef> {
  return new Set(job.kind === "plan" ? (job.completedSteps as StepRef[]) : []);
}

/** The `protocolVersion` of a `start` message, read before full validation (G19). */
function startProtocolVersion(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null) return undefined;
  const message = raw as { readonly type?: unknown; readonly protocolVersion?: unknown };
  return message.type === "start" ? message.protocolVersion : undefined;
}

/** The summary for the `result` message; nothing when there is nothing to say. */
function resultToDto(
  result: JobResult,
): { result: { itemsSkipped?: number; warnings?: string[] } } | undefined {
  const dto = {
    ...(result.itemsSkipped === undefined ? {} : { itemsSkipped: result.itemsSkipped }),
    ...(result.warnings === undefined ? {} : { warnings: [...result.warnings] }),
  };
  return Object.keys(dto).length === 0 ? undefined : { result: dto };
}
