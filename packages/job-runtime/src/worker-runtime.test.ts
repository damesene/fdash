import { WORKER_PROTOCOL_VERSION } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import type { SupervisorChannel } from "./supervisor-channel.ts";
import { WORKER_EXIT_CODES, WorkerRuntime, type WorkerTimers } from "./worker-runtime.ts";

class FakeChannel implements SupervisorChannel {
  readonly sent: unknown[] = [];
  #onMessage: (message: unknown) => void = () => undefined;
  #onDisconnect: () => void = () => undefined;
  send(message: unknown): void {
    this.sent.push(message);
  }
  onMessage(listener: (message: unknown) => void): void {
    this.#onMessage = listener;
  }
  onDisconnect(listener: () => void): void {
    this.#onDisconnect = listener;
  }
  deliver(message: unknown): void {
    this.#onMessage(message);
  }
  disconnect(): void {
    this.#onDisconnect();
  }
}

class ManualTimers implements WorkerTimers {
  readonly active = new Set<number>();
  #next = 0;
  setInterval(): unknown {
    this.#next += 1;
    this.active.add(this.#next);
    return this.#next;
  }
  clearInterval(handle: unknown): void {
    this.active.delete(handle as number);
  }
  now(): number {
    return 1000;
  }
}

function setup() {
  const channel = new FakeChannel();
  const timers = new ManualTimers();
  const exits: number[] = [];
  new WorkerRuntime(channel, (code) => exits.push(code), timers).start();
  return { channel, timers, exits };
}

const startMessage = {
  type: "start",
  protocolVersion: WORKER_PROTOCOL_VERSION,
  job: { id: "j1", kind: "plan", attempt: 1 },
  roots: [],
  completedSteps: [],
  heartbeatIntervalMs: 2000,
  verifyCrossDeviceMoveWithChecksum: false,
};

describe("WorkerRuntime", () => {
  it("announces readiness with its protocol version", () => {
    expect(setup().channel.sent).toEqual([{ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION }]);
  });

  it("exits when the supervisor disconnects, only once", () => {
    const { channel, exits } = setup();
    channel.disconnect();
    channel.disconnect();
    expect(exits).toEqual([WORKER_EXIT_CODES.supervisorGone]);
  });

  it("exits with the protocol error code on an invalid message", () => {
    const { channel, exits } = setup();
    channel.deliver({ type: "start", protocolVersion: 999 });
    expect(exits).toEqual([WORKER_EXIT_CODES.protocolError]);
    expect(channel.sent.at(-1)).toMatchObject({ type: "log", level: "error" });
  });

  it("answers start with UNSUPPORTED until M3 and stops its heartbeat", () => {
    const { channel, timers, exits } = setup();
    channel.deliver(startMessage);
    expect(channel.sent.at(-1)).toEqual({
      type: "result",
      status: "failed",
      error: { code: "UNSUPPORTED", message: "Job execution arrives in milestone M3" },
    });
    expect(timers.active.size).toBe(0);
    expect(exits).toEqual([WORKER_EXIT_CODES.completed]);
  });

  it("confirms cancellation", () => {
    const { channel, exits } = setup();
    channel.deliver({ type: "cancel", reason: "user" });
    expect(channel.sent.at(-1)).toEqual({ type: "result", status: "cancelled" });
    expect(exits).toEqual([0]);
  });
});
