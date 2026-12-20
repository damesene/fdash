import {
  errorToDto,
  planFromDto,
  progressToDto,
  questionToDto,
  stepToDto,
  toPathDto,
} from "@fdash/adapters-node";
import type { JobAnswer, MessageTransport, RootRegistry } from "@fdash/application";
import {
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
        void this.#run(message.job);
        return;
      case "cancel":
        this.#abort.abort();
        for (const resolve of this.#pending.values()) resolve(undefined);
        this.#pending.clear();
        if (!this.#started) {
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

  async #run(job: WorkerJob): Promise<void> {
    const outcome = await this.#execute(job);
    this.#flushSteps();
    this.#send({
      type: "result",
      status: outcome.status,
      ...(resultToDto(outcome.result) ?? {}),
      ...(outcome.status === "failed" ? { error: errorToDto(outcome.error) } : {}),
    });
    this.#finish(WORKER_EXIT_CODES.completed);
  }

  async #execute(job: WorkerJob): Promise<ExecutionOutcome> {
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
        completedSteps: new Set(job.completedSteps as StepRef[]),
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
