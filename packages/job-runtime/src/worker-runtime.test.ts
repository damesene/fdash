import { createTransportPair } from "@fdash/application/testing";
import { WORKER_PROTOCOL_VERSION } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { WORKER_EXIT_CODES, WorkerRuntime, type WorkerTimers } from "./worker-runtime.ts";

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

/** The worker talks over one end of an in-memory transport; the test plays the supervisor. */
function setup() {
  const [supervisor, worker] = createTransportPair();
  const sent: unknown[] = [];
  supervisor.onMessage((message) => sent.push(message));
  const timers = new ManualTimers();
  const exits: number[] = [];
  new WorkerRuntime(worker, (code) => exits.push(code), timers).start();
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const channel = {
    sent,
    deliver: async (message: unknown) => {
      supervisor.send(message);
      await settle();
    },
    disconnect: async () => {
      supervisor.close();
      await settle();
    },
  };
  return { channel, timers, exits, settle };
}

const startMessage = {
  type: "start",
  protocolVersion: WORKER_PROTOCOL_VERSION,
  job: { id: "j1", kind: "pluginTask", attempt: 1, task: { pluginId: "p", taskName: "t", input: null } },
  heartbeatIntervalMs: 2000,
};

describe("WorkerRuntime", () => {
  it("announces readiness with its protocol version", async () => {
    const { channel, settle } = setup();
    await settle();
    expect(channel.sent).toEqual([{ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION }]);
  });

  it("exits when the supervisor disconnects, only once", async () => {
    const { channel, exits } = setup();
    await channel.disconnect();
    await channel.disconnect();
    expect(exits).toEqual([WORKER_EXIT_CODES.supervisorGone]);
  });

  it("exits with the protocol error code on an invalid message", async () => {
    const { channel, exits, settle } = setup();
    await channel.deliver({ type: "start", protocolVersion: 999 });
    expect(exits).toEqual([WORKER_EXIT_CODES.protocolError]);
    await settle();
    expect(channel.sent.at(-1)).toMatchObject({ type: "log", level: "error" });
  });

  it("answers start with UNSUPPORTED until M3 and stops its heartbeat", async () => {
    const { channel, timers, exits, settle } = setup();
    await channel.deliver(startMessage);
    await settle();
    expect(channel.sent.at(-1)).toEqual({
      type: "result",
      status: "failed",
      error: { code: "UNSUPPORTED", message: "Job execution arrives in milestone M3" },
    });
    expect(timers.active.size).toBe(0);
    expect(exits).toEqual([WORKER_EXIT_CODES.completed]);
  });

  it("confirms cancellation", async () => {
    const { channel, exits, settle } = setup();
    await channel.deliver({ type: "cancel", reason: "user" });
    await settle();
    expect(channel.sent.at(-1)).toEqual({ type: "result", status: "cancelled" });
    expect(exits).toEqual([0]);
  });
});
