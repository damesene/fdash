import type { IncomingBinaryStream } from "@fdash-app/application";

/** How long a stream named in a result may take to arrive before it counts as lost. */
const ARRIVAL_TIMEOUT_MS = 30_000;

interface Waiter {
  readonly resolve: (stream: IncomingBinaryStream | undefined) => void;
  readonly timer: unknown;
}

export interface StreamTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * Binary streams a plugin process opened toward the core (a `vfs.read` result, an operation's
 * output), claimed by the id a message names. Bytes and messages travel on different channels
 * (ADR-0014), so a stream may arrive before or after the message naming it. A stream nobody claims
 * is cancelled when the call it was announced for ends (`$/stream`), so a plugin cannot pile up
 * unread streams.
 */
export class IncomingStreams {
  readonly #timers: StreamTimers;
  readonly #arrived = new Map<number, IncomingBinaryStream>();
  readonly #waiting = new Map<number, Waiter>();
  readonly #dropped = new Set<number>();
  readonly #byCall = new Map<number, Set<number>>();
  #closed = false;

  constructor(
    link: { onStream(listener: (stream: IncomingBinaryStream) => void): void },
    timers: StreamTimers,
  ) {
    this.#timers = timers;
    link.onStream((stream) => this.#arrive(stream));
  }

  /** The plugin announced stream `stream` for its call `call` (`$/stream`). */
  announced(call: number, stream: number): void {
    const streams = this.#byCall.get(call) ?? new Set<number>();
    streams.add(stream);
    this.#byCall.set(call, streams);
  }

  /** The stream with this id, once it arrived; `undefined` when it never comes (link gone, timeout). */
  take(id: number): Promise<IncomingBinaryStream | undefined> {
    for (const streams of this.#byCall.values()) streams.delete(id);
    const arrived = this.#arrived.get(id);
    if (arrived !== undefined) {
      this.#arrived.delete(id);
      return Promise.resolve(arrived);
    }
    if (this.#closed || this.#waiting.has(id)) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      const timer = this.#timers.setTimeout(() => {
        this.#waiting.delete(id);
        this.#dropped.add(id);
        resolve(undefined);
      }, ARRIVAL_TIMEOUT_MS);
      this.#waiting.set(id, { resolve, timer });
    });
  }

  /** The call ended: streams announced for it and not taken are cancelled. */
  callEnded(call: number): void {
    const streams = this.#byCall.get(call);
    this.#byCall.delete(call);
    for (const id of streams ?? []) this.drop(id);
  }

  /** Cancels a stream, now or when it arrives. */
  drop(id: number): void {
    const arrived = this.#arrived.get(id);
    this.#arrived.delete(id);
    if (arrived !== undefined) {
      arrived.cancel();
      return;
    }
    this.#dropped.add(id);
  }

  /** The link is gone: nothing more arrives. */
  close(): void {
    this.#closed = true;
    for (const [id, waiter] of this.#waiting) {
      this.#timers.clearTimeout(waiter.timer);
      waiter.resolve(undefined);
      this.#waiting.delete(id);
    }
    for (const stream of this.#arrived.values()) stream.cancel();
    this.#arrived.clear();
  }

  #arrive(stream: IncomingBinaryStream): void {
    if (this.#dropped.delete(stream.id)) {
      stream.cancel();
      return;
    }
    const waiter = this.#waiting.get(stream.id);
    if (waiter !== undefined) {
      this.#waiting.delete(stream.id);
      this.#timers.clearTimeout(waiter.timer);
      waiter.resolve(stream);
      return;
    }
    this.#arrived.set(stream.id, stream);
  }
}
