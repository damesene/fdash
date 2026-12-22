import { IncomingStreams } from "@fdash-app/adapters-node";
import type {
  HttpClient,
  JobAnswer,
  ManagedProcess,
  MessageTransport,
  ProcessSpec,
  RootRegistry,
} from "@fdash-app/application";
import {
  announcedWorkerProtocolVersion,
  incompatibleWorkerProtocolDetails,
  type SupervisorToWorker,
  SupervisorToWorkerSchema,
  WORKER_PROTOCOL_VERSION,
  type WorkerJob,
  type WorkerRoot,
  type WorkerStep,
  type WorkerToSupervisor,
} from "@fdash-app/contracts";
import {
  errorToDto,
  progressToDto,
  questionToDto,
  resultToDto,
  stepToDto,
  toPathDto,
} from "@fdash-app/core-api/wire";
import { domainError, type JobResult, type StepRef } from "@fdash-app/domain";
import { executeJob } from "./execute-job.ts";
import type { ExecutionOutcome, ExecutionReporter } from "./executor/types.ts";
import { type NewQuestion, PendingQuestions } from "./pending-questions.ts";
import type { SandboxEnvironment } from "./plugin-sandbox/plan-sandboxes.ts";
import { pluginTaskResult } from "./plugin-task/plugin-task-result.ts";
import { StoreRequests } from "./plugin-task/store-requests.ts";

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
  /** Starts a plugin sandbox process for a plugin task (ADR-0013, ADR-0024). */
  readonly spawn?: (spec: ProcessSpec) => ManagedProcess;
  readonly setTimeout?: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout?: (handle: unknown) => void;
  /** Makes plugin tasks' `http.fetch` requests (brief 8.8); without it they answer `unsupported`. */
  readonly http?: HttpClient;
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
  readonly #questions = new PendingQuestions((question) =>
    this.#send({ type: "question", question: questionToDto(question) }),
  );
  readonly #store = new StoreRequests((message) => this.#send(message));
  #steps: WorkerStep[] = [];
  #timers: unknown[] = [];
  #started = false;
  /** A plan job waiting for further pages of completed step refs before it runs (F-07). */
  #awaitingSteps: { readonly job: WorkerJob; readonly refs: Set<StepRef> } | undefined;
  #finished = false;
  /** Binary streams of the supervisor, claimed by id: a plan's `writeFile` contents (P-13). */
  #streams: IncomingStreams | undefined;

  constructor(options: WorkerRuntimeOptions) {
    this.#options = options;
  }

  start(): void {
    const { setTimeout, clearTimeout } = this.#options;
    this.#streams = new IncomingStreams(this.#options.channel, {
      setTimeout: setTimeout ?? (() => undefined),
      clearTimeout: clearTimeout ?? (() => undefined),
    });
    this.#options.channel.onDisconnect(() => {
      this.#streams?.close();
      this.#abort.abort();
      this.#finish(WORKER_EXIT_CODES.supervisorGone);
    });
    this.#options.channel.onMessage((raw) => this.#handle(raw));
    this.#send({ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION });
  }

  #handle(raw: unknown): void {
    const version = announcedWorkerProtocolVersion(raw, "start");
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
        this.#questions.cancelAll();
        if (!this.#started || this.#awaitingSteps !== undefined) {
          // Not executing yet (no job, or still receiving completed steps): nothing to undo.
          this.#awaitingSteps = undefined;
          this.#send({ type: "result", status: "cancelled" });
          this.#finish(WORKER_EXIT_CODES.completed);
        }
        return;
      case "answer":
        this.#questions.answered({
          questionId: message.questionId,
          resolution: message.resolution,
          applyToAll: message.applyToAll,
        });
        return;
      case "choice":
        this.#questions.answered({ questionId: message.questionId, choice: message.choice });
        return;
      case "storeResult":
        this.#store.settle(message);
        return;
    }
  }

  /** Sends a question and waits for its answer; `undefined` when the job is cancelled. */
  #ask(question: NewQuestion): Promise<JobAnswer | undefined> {
    if (this.#abort.signal.aborted) return Promise.resolve(undefined);
    // Steps done so far are saved before the job waits for the user.
    this.#flushSteps();
    return this.#questions.ask(question);
  }

  async #run(job: WorkerJob, completed: ReadonlySet<StepRef>): Promise<void> {
    if (job.kind === "pluginTask") {
      await this.#runPluginTask(job);
      return;
    }
    const outcome = await this.#execute(job, completed);
    this.#flushSteps();
    this.#send({
      type: "result",
      status: outcome.status,
      ...(resultSummary(outcome.result) ?? {}),
      ...(outcome.status === "failed" ? { error: errorToDto(outcome.error) } : {}),
    });
    this.#finish(WORKER_EXIT_CODES.completed);
  }

  #execute(job: WorkerJob, completed: ReadonlySet<StepRef>): Promise<ExecutionOutcome> {
    if (job.kind === "pluginTask") throw new Error("plugin tasks run in #runPluginTask");
    return executeJob(job, {
      roots: this.#options.roots(job.roots),
      completed,
      signal: this.#abort.signal,
      clock: { now: () => this.#options.timers.now() },
      send: (message) => this.#send(message),
      reporter: this.#reporter(),
      sandboxes: this.#sandboxes(),
      openStream: () => this.#options.channel.openStream(),
      takeStream: (id) => this.#streams?.take(id) ?? Promise.resolve(undefined),
    });
  }

  /** How plugin sandboxes start in this worker; `undefined` when it cannot start processes. */
  #sandboxes(): Omit<SandboxEnvironment, "signal"> | undefined {
    const { spawn, setTimeout, clearTimeout } = this.#options;
    if (spawn === undefined || setTimeout === undefined || clearTimeout === undefined) return undefined;
    return {
      spawn,
      setTimeout,
      clearTimeout,
      log: (pluginId, level, message) => this.#send({ type: "log", level, message, fields: { pluginId } }),
    };
  }

  async #runPluginTask(job: Extract<WorkerJob, { kind: "pluginTask" }>): Promise<void> {
    const sandboxes = this.#sandboxes();
    const result = await pluginTaskResult(
      job,
      sandboxes === undefined
        ? undefined
        : {
            ...sandboxes,
            roots: this.#options.roots(job.roots),
            signal: this.#abort.signal,
            now: () => this.#options.timers.now(),
            progress: (progress) => this.#send({ type: "progress", progress: progressToDto(progress) }),
            ask: async (question) => {
              const answer = await this.#ask(question);
              return answer !== undefined && "choice" in answer ? answer : undefined;
            },
            store: (request) => this.#store.request(request),
            log: (level, message) => sandboxes.log(job.task.pluginId, level, message),
            ...(this.#options.http === undefined ? {} : { http: this.#options.http }),
          },
    );
    this.#store.close();
    this.#send(result);
    this.#finish(WORKER_EXIT_CODES.completed);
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
      ask: async (question) => {
        const answer = await this.#ask(question);
        return answer !== undefined && "resolution" in answer ? answer : undefined;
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

/** The summary for the `result` message; nothing when there is nothing to say. */
function resultSummary(result: JobResult): { result: ReturnType<typeof resultToDto> } | undefined {
  const dto = resultToDto(result);
  return Object.keys(dto).length === 0 ? undefined : { result: dto };
}
