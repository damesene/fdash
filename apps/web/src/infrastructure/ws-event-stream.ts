import { API_PREFIX, API_VERSION, type VfsPathDto } from "@fdash-app/contracts";
import {
  type CoreSignal,
  type EventSequence,
  INITIAL_EVENT_SEQUENCE,
  readFrame,
  reconnectDelayMs,
  resumeFrom,
  type ServerVersions,
} from "@fdash-app/web-core";
import type { EventStream } from "./http-core-client.ts";

/**
 * The URL of `WS /api/v1/events` for a page at `pageUrl`, from the same base URL and API prefix the
 * HTTP client uses (`HttpCoreClientOptions.baseUrl`; `""` is the page's origin): `http` becomes
 * `ws`, `https` becomes `wss`.
 */
export function eventsUrl(pageUrl: string, baseUrl = ""): string {
  const url = new URL(`${baseUrl}${API_PREFIX}/events`, pageUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.hash = "";
  return url.href;
}

/** The parts of a browser `WebSocket` the stream uses (a fake in tests). */
export interface SocketLike {
  onopen: (() => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: (() => void) | null;
  send(data: string): void;
  close(): void;
}

export interface BrowserEventStreamOptions {
  readonly url: string;
  readonly createSocket?: (url: string) => SocketLike;
  readonly setTimer?: (run: () => void, ms: number) => unknown;
  readonly clearTimer?: (timer: unknown) => void;
  readonly random?: () => number;
}

/**
 * `WS /api/v1/events` in the browser (C4, ADR-0015): connects while anyone listens, sends `hello`
 * with the position to resume from, reads frames with `readFrame` and reconnects with backoff.
 * Every reconnect ends in a `resync` signal (the server has no replay in v1), so listeners reload
 * their state over HTTP.
 */
export class BrowserEventStream implements EventStream {
  readonly #options: BrowserEventStreamOptions;
  readonly #listeners = new Set<(signal: CoreSignal) => void>();
  readonly #versionListeners: ((versions: ServerVersions) => void)[] = [];
  #socket: SocketLike | undefined;
  #sequence: EventSequence = INITIAL_EVENT_SEQUENCE;
  #attempt = 0;
  #timer: unknown;
  #mountsInUse: readonly VfsPathDto[] = [];
  #ready = false;

  constructor(options: BrowserEventStreamOptions) {
    this.#options = options;
  }

  onVersions(listener: (versions: ServerVersions) => void): void {
    this.#versionListeners.push(listener);
  }

  reportMountsInUse(paths: readonly VfsPathDto[]): void {
    this.#mountsInUse = paths;
    if (this.#ready) this.#sendMounts();
  }

  subscribe(listener: (signal: CoreSignal) => void): () => void {
    this.#listeners.add(listener);
    if (this.#listeners.size === 1) this.#connect();
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) this.#disconnect();
    };
  }

  #connect(): void {
    const create = this.#options.createSocket ?? ((url) => new WebSocket(url) as unknown as SocketLike);
    const socket = create(this.#options.url);
    this.#socket = socket;
    socket.onopen = () =>
      socket.send(JSON.stringify({ type: "hello", apiVersion: API_VERSION, ...resumeFrom(this.#sequence) }));
    socket.onmessage = (event) => this.#receive(socket, event.data);
    socket.onclose = () => {
      if (this.#socket !== socket) return;
      this.#socket = undefined;
      this.#ready = false;
      this.#emit({ type: "connection", connected: false });
      this.#scheduleReconnect();
    };
  }

  #receive(socket: SocketLike, data: unknown): void {
    let message: unknown;
    try {
      message = typeof data === "string" ? (JSON.parse(data) as unknown) : undefined;
    } catch {
      message = undefined;
    }
    const outcome = readFrame(this.#sequence, message);
    this.#sequence = outcome.sequence;
    if (outcome.protocolError === true) {
      socket.close();
      return;
    }
    if (outcome.versions !== undefined) {
      this.#attempt = 0;
      // The server forgets a connection's mounts when it ends: report them again after `welcome`.
      this.#ready = true;
      if (this.#mountsInUse.length > 0) this.#sendMounts();
      this.#emit({ type: "connection", connected: true });
      for (const listener of this.#versionListeners) listener(outcome.versions);
    }
    for (const signal of outcome.signals) this.#emit(signal);
  }

  #sendMounts(): void {
    this.#socket?.send(JSON.stringify({ type: "mounts.inUse", paths: this.#mountsInUse }));
  }

  #scheduleReconnect(): void {
    if (this.#listeners.size === 0) return;
    const delay = reconnectDelayMs(this.#attempt, (this.#options.random ?? Math.random)());
    this.#attempt += 1;
    const setTimer = this.#options.setTimer ?? ((run, ms) => setTimeout(run, ms));
    this.#timer = setTimer(() => {
      this.#timer = undefined;
      if (this.#listeners.size > 0 && this.#socket === undefined) this.#connect();
    }, delay);
  }

  #disconnect(): void {
    const socket = this.#socket;
    this.#socket = undefined;
    this.#ready = false;
    socket?.close();
    if (this.#timer !== undefined) {
      (this.#options.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)))(
        this.#timer,
      );
      this.#timer = undefined;
    }
  }

  #emit(signal: CoreSignal): void {
    for (const listener of this.#listeners) listener(signal);
  }
}
