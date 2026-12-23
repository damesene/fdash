import {
  type DesktopClientMessage,
  type DesktopCoreMessage,
  DesktopCoreMessageSchema,
} from "@fdash-app/contracts";

/** The parts of a `MessagePort` the channel uses (a fake in tests). */
export interface PortLike {
  /** Delivers every message's data to `receive` (`null`: stop). */
  listen(receive: ((data: unknown) => void) | null): void;
  postMessage(message: string): void;
  close(): void;
}

/** A browser `MessagePort` as a {@link PortLike}. */
export function portLike(port: MessagePort): PortLike {
  return {
    listen: (receive) => {
      port.onmessage = receive === null ? null : (event) => receive(event.data);
    },
    postMessage: (message) => port.postMessage(message),
    close: () => port.close(),
  };
}

type Reply = Extract<DesktopCoreMessage, { type: "reply" }>;
type CallRequest = Extract<DesktopClientMessage, { type: "call" }>["request"];

interface EventListener {
  readonly message: (text: string) => void;
  readonly closed: () => void;
}

/**
 * The page's end of its channel to the desktop app's core (ADR-0006): JSON text messages over a
 * `MessagePort` (`DesktopClientMessageSchema` out, `DesktopCoreMessageSchema` in, both checked).
 * Calls wait for their reply by id; event connections are multiplexed by id. When the core
 * restarts, a new port replaces the old one: calls still waiting fail as not delivered (a mutating
 * call is then sent again with its idempotency key) and event connections close, so their streams
 * reconnect and resync.
 */
export class DesktopChannel {
  #port: PortLike | undefined;
  #nextId = 1;
  readonly #calls = new Map<number, (reply: Reply | undefined) => void>();
  readonly #events = new Map<string, EventListener>();
  readonly #waiting: (() => void)[] = [];

  /** Uses `port` from now on; the previous port is closed. */
  attach(port: PortLike): void {
    this.#detach();
    this.#port = port;
    port.listen((data) => this.#receive(data));
    for (const resume of this.#waiting.splice(0)) resume();
  }

  /** Calls a JSON route by name; `undefined` when the core could not be reached. */
  async call(route: string, request: CallRequest, signal: AbortSignal): Promise<Reply | undefined> {
    const port = await this.#ready(signal);
    if (port === undefined) return undefined;
    const id = this.#nextId++;
    return new Promise((resolve) => {
      const done = (reply: Reply | undefined) => {
        this.#calls.delete(id);
        signal.removeEventListener("abort", abort);
        resolve(reply);
      };
      const abort = () => done(undefined);
      this.#calls.set(id, done);
      signal.addEventListener("abort", abort, { once: true });
      this.#send(port, { type: "call", id, route, request });
    });
  }

  /** Opens an event connection; `listener` hears its messages and its end. */
  openEvents(id: string, listener: EventListener): boolean {
    const port = this.#port;
    if (port === undefined) return false;
    this.#events.set(id, listener);
    this.#send(port, { type: "events.open", id });
    return true;
  }

  sendEvent(id: string, text: string): void {
    if (this.#port !== undefined && this.#events.has(id))
      this.#send(this.#port, { type: "events.send", id, text });
  }

  closeEvents(id: string): void {
    if (!this.#events.delete(id)) return;
    if (this.#port !== undefined) this.#send(this.#port, { type: "events.close", id });
  }

  /** Waits for a port (the first one arrives shortly after the page asked for it). */
  #ready(signal: AbortSignal): Promise<PortLike | undefined> {
    if (this.#port !== undefined) return Promise.resolve(this.#port);
    return new Promise((resolve) => {
      const resume = () => {
        signal.removeEventListener("abort", abort);
        resolve(this.#port);
      };
      const abort = () => {
        const index = this.#waiting.indexOf(resume);
        if (index !== -1) this.#waiting.splice(index, 1);
        resolve(undefined);
      };
      this.#waiting.push(resume);
      signal.addEventListener("abort", abort, { once: true });
    });
  }

  #send(port: PortLike, message: DesktopClientMessage): void {
    port.postMessage(JSON.stringify(message));
  }

  #receive(data: unknown): void {
    let value: unknown;
    try {
      value = typeof data === "string" ? (JSON.parse(data) as unknown) : undefined;
    } catch {
      value = undefined;
    }
    const parsed = DesktopCoreMessageSchema.safeParse(value);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.type === "reply") {
      this.#calls.get(message.id)?.(message);
    } else if (message.type === "events.message") {
      this.#events.get(message.id)?.message(message.text);
    } else {
      const listener = this.#events.get(message.id);
      this.#events.delete(message.id);
      listener?.closed();
    }
  }

  #detach(): void {
    const port = this.#port;
    if (port === undefined) return;
    this.#port = undefined;
    port.listen(null);
    port.close();
    for (const done of [...this.#calls.values()]) done(undefined);
    const events = [...this.#events.values()];
    this.#events.clear();
    for (const listener of events) listener.closed();
  }
}
