import { API_PREFIX, API_VERSION, JobSchema, WsEnvelopeSchema } from "@fdash-app/contracts";
import { z } from "zod";
import type { EventReport } from "./result-schema.ts";

/**
 * What the suite reads of a `job.updated` payload: the job's id, status and error, picked from the
 * contract's `JobSchema` (the plan it also carries is not parsed, so a 10,000-operation plan does not
 * slow the client down while the core works).
 */
const JobStatusPayloadSchema = z.object({ job: JobSchema.pick({ id: true, status: true, error: true }) });
type JobStatus = z.infer<typeof JobStatusPayloadSchema>["job"];

const TERMINAL = new Set(["succeeded", "failed", "cancelled", "interrupted", "waitingInput"]);

interface Waiter {
  readonly resolve: (job: JobStatus) => void;
  readonly reject: (error: Error) => void;
}

/**
 * The core's event stream (`WS /api/v1/events`, ADR-0015): hello, welcome, then events. Counts every
 * event by type (for the event rate of a scenario) and resolves waiters when a job reaches a final
 * status. Final statuses seen before anyone waits are kept, so a fast job is never missed.
 */
export class EventStream {
  readonly #socket: WebSocket;
  readonly #finished = new Map<string, JobStatus>();
  readonly #waiters = new Map<string, Waiter>();
  #counts: Record<string, number> = {};
  #bytes = 0;
  #since = performance.now();
  #resyncs = 0;
  #apiVersion: string | undefined;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener("message", (event) => this.#onMessage(event.data));
  }

  static async open(origin: string, timeoutMs = 10_000): Promise<EventStream> {
    const socket = new WebSocket(`${origin.replace(/^http/, "ws")}${API_PREFIX}/events`);
    const stream = new EventStream(socket);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no welcome on the event stream")), timeoutMs);
      socket.addEventListener("error", () => reject(new Error("the event stream failed to open")));
      socket.addEventListener("open", () =>
        socket.send(JSON.stringify({ type: "hello", apiVersion: API_VERSION })),
      );
      socket.addEventListener("message", (event) => {
        clearTimeout(timer);
        stream.#apiVersion ??= welcomeApiVersion(event.data);
        resolve();
      });
    });
    socket.addEventListener("close", () => {
      for (const waiter of stream.#waiters.values()) waiter.reject(new Error("the event stream closed"));
      stream.#waiters.clear();
    });
    return stream;
  }

  #onMessage(data: unknown): void {
    if (typeof data !== "string") return;
    this.#bytes += Buffer.byteLength(data);
    const envelope = WsEnvelopeSchema.safeParse(JSON.parse(data));
    if (!envelope.success) return;
    const { type, payload } = envelope.data;
    this.#counts[type] = (this.#counts[type] ?? 0) + 1;
    if (type === "resync") this.#resyncs += 1;
    if (type !== "job.updated") return;
    const parsed = JobStatusPayloadSchema.safeParse(payload);
    if (!parsed.success || !TERMINAL.has(parsed.data.job.status)) return;
    const job = parsed.data.job;
    this.#finished.set(job.id, job);
    const waiter = this.#waiters.get(job.id);
    if (waiter !== undefined) {
      this.#waiters.delete(job.id);
      waiter.resolve(job);
    }
  }

  /** Resolves with the job once it reached a final status; rejects when it did not succeed. */
  async waitForJob(id: string, timeoutMs: number): Promise<void> {
    const job = await new Promise<JobStatus>((resolve, reject) => {
      const known = this.#finished.get(id);
      if (known !== undefined) {
        resolve(known);
        return;
      }
      const timer = setTimeout(() => {
        this.#waiters.delete(id);
        reject(new Error(`job ${id} did not finish within ${timeoutMs} ms`));
      }, timeoutMs);
      this.#waiters.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
    });
    if (job.status !== "succeeded") {
      throw new Error(
        `job ${id} ended ${job.status}${job.error === undefined ? "" : `: ${job.error.message}`}`,
      );
    }
  }

  /** Starts counting events afresh (at the start of a scenario). */
  resetCounts(): void {
    this.#counts = {};
    this.#bytes = 0;
    this.#since = performance.now();
  }

  report(): EventReport {
    const count = Object.values(this.#counts).reduce((sum, value) => sum + value, 0);
    const seconds = (performance.now() - this.#since) / 1000;
    return {
      count,
      bytes: this.#bytes,
      perSecond: seconds > 0 ? count / seconds : 0,
      byType: { ...this.#counts },
    };
  }

  /** The API version the core announced in its `welcome` message. */
  get apiVersion(): string | undefined {
    return this.#apiVersion;
  }

  /** `resync` messages seen: the core dropped events for this client (a warning in the report). */
  get resyncs(): number {
    return this.#resyncs;
  }

  close(): void {
    this.#socket.close();
  }
}

const WelcomePayloadSchema = z.object({ apiVersion: z.string() });

function welcomeApiVersion(data: unknown): string | undefined {
  if (typeof data !== "string") return undefined;
  const envelope = WsEnvelopeSchema.safeParse(JSON.parse(data));
  if (!envelope.success || envelope.data.type !== "welcome") return undefined;
  const payload = WelcomePayloadSchema.safeParse(envelope.data.payload);
  return payload.success ? payload.data.apiVersion : undefined;
}
