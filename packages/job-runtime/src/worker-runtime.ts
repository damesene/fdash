import type { MessageTransport } from "@fdash/application";
import {
  type SupervisorToWorker,
  SupervisorToWorkerSchema,
  WORKER_PROTOCOL_VERSION,
  type WorkerToSupervisor,
} from "@fdash/contracts";

/** How the worker process ends; the entry point maps this to `process.exit`. */
export type WorkerExit = (code: number) => void;

/** Exit codes the WorkerPool interprets (brief 7.3). */
export const WORKER_EXIT_CODES = { completed: 0, supervisorGone: 0, protocolError: 70 } as const;

export interface WorkerTimers {
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
  now(): number;
}

/**
 * Runs inside a worker process: announces readiness, validates every message from the supervisor,
 * sends heartbeats while a job runs and exits when the supervisor disconnects, so an orphaned worker
 * never keeps running (brief 7.1). It talks to the supervisor only through a `MessageTransport`.
 *
 * M0 scope: the protocol skeleton. Executing plans arrives in M3; until then `start` is answered
 * with a failed result (`UNSUPPORTED`).
 */
export class WorkerRuntime {
  readonly #channel: MessageTransport;
  readonly #exit: WorkerExit;
  readonly #timers: WorkerTimers;
  #heartbeat: unknown;
  #finished = false;

  constructor(channel: MessageTransport, exit: WorkerExit, timers: WorkerTimers) {
    this.#channel = channel;
    this.#exit = exit;
    this.#timers = timers;
  }

  start(): void {
    this.#channel.onDisconnect(() => this.#finish(WORKER_EXIT_CODES.supervisorGone));
    this.#channel.onMessage((raw) => this.#handle(raw));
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
        this.#heartbeat = this.#timers.setInterval(
          () => this.#send({ type: "heartbeat", ts: this.#timers.now() }),
          message.heartbeatIntervalMs,
        );
        this.#send({
          type: "result",
          status: "failed",
          error: { code: "UNSUPPORTED", message: "Job execution arrives in milestone M3" },
        });
        this.#finish(WORKER_EXIT_CODES.completed);
        return;
      case "cancel":
        this.#send({ type: "result", status: "cancelled" });
        this.#finish(WORKER_EXIT_CODES.completed);
        return;
      case "answer":
        // No questions are asked before M3; an unexpected answer is ignored.
        return;
    }
  }

  #send(message: WorkerToSupervisor): void {
    this.#channel.send(message);
  }

  #finish(code: number): void {
    if (this.#finished) {
      return;
    }
    this.#finished = true;
    if (this.#heartbeat !== undefined) {
      this.#timers.clearInterval(this.#heartbeat);
    }
    this.#exit(code);
  }
}
