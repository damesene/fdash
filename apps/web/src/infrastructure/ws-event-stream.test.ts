import { API_VERSION } from "@fdash-app/contracts";
import type { CoreSignal } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { BrowserEventStream, eventsUrl, type SocketLike } from "./ws-event-stream.ts";

class FakeSocket implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  readonly sent: unknown[] = [];
  closed = false;

  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }

  close(): void {
    this.closed = true;
    this.onclose?.();
  }

  receive(message: unknown): void {
    this.onmessage?.({ data: typeof message === "string" ? message : JSON.stringify(message) });
  }
}

const welcome = (startId: string) => ({
  seq: 0,
  type: "welcome",
  version: 1,
  payload: { apiVersion: "1.0.0", build: "b1", startId, resumed: false },
});

function setup() {
  const sockets: FakeSocket[] = [];
  const timers: { run: () => void; ms: number }[] = [];
  const stream = new BrowserEventStream({
    url: "ws://fdash/api/v1/events",
    createSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    setTimer: (run, ms) => timers.push({ run, ms }),
    clearTimer: () => undefined,
    random: () => 1,
  });
  const signals: string[] = [];
  const record = (signal: CoreSignal) =>
    signals.push(
      signal.type === "event"
        ? `${signal.message.type} ${signal.message.seq}`
        : signal.type === "connection"
          ? `connected ${String(signal.connected)}`
          : signal.type,
    );
  return { stream, sockets, timers, signals, record };
}

describe("BrowserEventStream", () => {
  it("says hello, reloads state on welcome and delivers events", () => {
    const { stream, sockets, signals, record } = setup();
    const versions: unknown[] = [];
    stream.onVersions((seen) => versions.push(seen));
    stream.subscribe(record);
    const socket = sockets[0] as FakeSocket;
    socket.onopen?.();
    expect(socket.sent).toEqual([{ type: "hello", apiVersion: API_VERSION }]);
    socket.receive(welcome("s1"));
    socket.receive({ seq: 1, type: "settings.changed", version: 1, payload: { revision: 4 } });
    expect(signals).toEqual(["connected true", "resync", "settings.changed 1"]);
    expect(versions).toEqual([{ apiVersion: "1.0.0", build: "b1" }]);
  });

  it("reconnects with backoff, resuming from the last event, and stops with the last listener", () => {
    const { stream, sockets, timers, signals, record } = setup();
    const stop = stream.subscribe(record);
    const first = sockets[0] as FakeSocket;
    first.onopen?.();
    first.receive(welcome("s1"));
    first.receive({ seq: 1, type: "plugins.changed", version: 1, payload: {} });
    first.onclose?.();
    expect(signals.at(-1)).toBe("connected false");
    expect(timers.map((timer) => timer.ms)).toEqual([500]);
    timers[0]?.run();
    const second = sockets[1] as FakeSocket;
    second.onopen?.();
    expect(second.sent).toEqual([{ type: "hello", apiVersion: API_VERSION, lastSeq: 1, startId: "s1" }]);
    second.receive("not json");
    expect(second.closed).toBe(true);
    expect(timers.map((timer) => timer.ms)).toEqual([500, 1000]);
    stop();
    timers[1]?.run();
    expect(sockets).toHaveLength(2);
  });
});

describe("eventsUrl", () => {
  it("follows the page's scheme and the API base of the HTTP client", () => {
    expect(eventsUrl("http://host:8080/app?x=1#y")).toBe("ws://host:8080/api/v1/events");
    expect(eventsUrl("https://host/")).toBe("wss://host/api/v1/events");
    expect(eventsUrl("https://host/", "/fdash")).toBe("wss://host/fdash/api/v1/events");
    expect(eventsUrl("http://page/", "https://api.example")).toBe("wss://api.example/api/v1/events");
  });
});
