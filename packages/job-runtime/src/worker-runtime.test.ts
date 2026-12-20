import { toPathDto } from "@fdash/adapters-node";
import {
  createTransportPair,
  FakeClock,
  InMemoryRootRegistry,
  InMemoryVfs,
} from "@fdash/application/testing";
import { WORKER_PROTOCOL_VERSION, WorkerToSupervisorSchema } from "@fdash/contracts";
import { unwrap, VfsPath } from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { WORKER_EXIT_CODES, WorkerRuntime, type WorkerTimers } from "./worker-runtime.ts";

class ManualTimers implements WorkerTimers {
  readonly active = new Map<number, () => void>();
  #next = 0;
  setInterval(callback: () => void): unknown {
    this.#next += 1;
    this.active.set(this.#next, callback);
    return this.#next;
  }
  clearInterval(handle: unknown): void {
    this.active.delete(handle as number);
  }
  now(): number {
    return 1000;
  }
}

const p = (text: string) => unwrap(VfsPath.parseText(text));

/** The worker talks over one end of an in-memory transport; the test plays the supervisor. */
function setup() {
  const [supervisor, worker] = createTransportPair();
  const sent: { type: string; [key: string]: unknown }[] = [];
  supervisor.onMessage((message) => sent.push(WorkerToSupervisorSchema.parse(message)));
  const timers = new ManualTimers();
  const exits: number[] = [];
  const clock = new FakeClock(1000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock })
    .seedFile("/a.txt", "aaaa")
    .seedFile("/b.txt", "bb")
    .seedDir("/out");
  new WorkerRuntime({
    channel: worker,
    exit: (code) => exits.push(code),
    timers,
    roots: () => new InMemoryRootRegistry([media]),
  }).start();
  const settle = async () => {
    for (let index = 0; index < 20; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  };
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
  return { channel, timers, exits, settle, media };
}

function startPlan(operations: unknown[], conflictPolicy = "ask") {
  return {
    type: "start",
    protocolVersion: WORKER_PROTOCOL_VERSION,
    job: {
      kind: "plan",
      id: "j1",
      attempt: 1,
      plan: {
        id: "p1",
        title: "Copy",
        origin: { kind: "core" },
        operations,
        conflictPolicy,
        requiresConfirmation: false,
      },
      roots: [
        {
          id: "media",
          capabilities: {
            writable: true,
            caseSensitive: true,
            supportsSymlinks: false,
            supportsPosixPermissions: false,
          },
          provider: { type: "local", osPath: "/unused" },
        },
      ],
      plugins: [],
      completedSteps: [],
      verifyCrossDeviceMoveWithChecksum: false,
    },
    heartbeatIntervalMs: 2000,
  };
}

const copy = (from: string, to: string) => ({ type: "copy", from: toPathDto(p(from)), to: toPathDto(p(to)) });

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

  it("runs a plan: progress, the step started with its partial file, steps, result, timers stopped", async () => {
    const { channel, timers, exits, media } = setup();
    await channel.deliver(startPlan([copy("media:/a.txt", "media:/out/a.txt")]));
    const types = channel.sent.map((message) => message.type);
    expect(types[0]).toBe("ready");
    expect(types).toContain("progress");
    expect(types.slice(-2)).toEqual(["stepsDone", "result"]);
    expect(channel.sent.find((message) => message.type === "stepStarted")).toMatchObject({
      ref: "0:",
      partial: { rootId: "media", segments: ["out", ".fdash-partial-j1-1"] },
    });
    expect(channel.sent.at(-1)).toEqual({ type: "result", status: "succeeded" });
    expect(unwrap(await media.stat(p("media:/out/a.txt"))).size).toBe(4);
    expect(timers.active.size).toBe(0);
    expect(exits).toEqual([WORKER_EXIT_CODES.completed]);
  });

  it("asks about a conflict and continues with the answer", async () => {
    const { channel, media } = setup();
    media.seedFile("/out/a.txt", "old");
    await channel.deliver(startPlan([copy("media:/a.txt", "media:/out/a.txt")]));
    const question = channel.sent.find((message) => message.type === "question") as
      | { question: { questionId: string } }
      | undefined;
    expect(question?.question).toMatchObject({ kind: "conflict", sourceSize: 4, targetSize: 3 });
    await channel.deliver({ type: "answer", questionId: "unknown", resolution: "skip", applyToAll: false });
    expect(channel.sent.at(-1)?.type).toBe("question");
    await channel.deliver({
      type: "answer",
      questionId: question?.question.questionId,
      resolution: "overwrite",
      applyToAll: false,
    });
    expect(channel.sent.at(-1)).toEqual({ type: "result", status: "succeeded" });
    expect(unwrap(await media.stat(p("media:/out/a.txt"))).size).toBe(4);
  });

  it("is cancelled while it waits for an answer", async () => {
    const { channel, exits } = setup();
    await channel.deliver(startPlan([copy("media:/a.txt", "media:/b.txt")]));
    expect(channel.sent.at(-1)?.type).toBe("question");
    await channel.deliver({ type: "cancel", reason: "user" });
    expect(channel.sent.at(-1)).toEqual({ type: "result", status: "cancelled" });
    expect(exits).toEqual([WORKER_EXIT_CODES.completed]);
  });

  it("reports a failed step with its error and a summary of skipped items", async () => {
    const { channel } = setup();
    await channel.deliver(
      startPlan(
        [copy("media:/a.txt", "media:/b.txt"), copy("media:/missing.txt", "media:/out/m.txt")],
        "skip",
      ),
    );
    expect(channel.sent.at(-1)).toMatchObject({
      type: "result",
      status: "failed",
      result: { itemsSkipped: 1 },
      error: { code: "NOT_FOUND" },
    });
  });

  it("confirms a cancel that arrives before the job starts", async () => {
    const { channel, exits } = setup();
    await channel.deliver({ type: "cancel", reason: "user" });
    expect(channel.sent.at(-1)).toEqual({ type: "result", status: "cancelled" });
    expect(exits).toEqual([0]);
  });

  it("fails plugin tasks as unsupported for now", async () => {
    const { channel } = setup();
    await channel.deliver({
      type: "start",
      protocolVersion: WORKER_PROTOCOL_VERSION,
      job: { id: "j1", kind: "pluginTask", attempt: 1, task: { pluginId: "p", taskName: "t", input: null } },
      heartbeatIntervalMs: 2000,
    });
    expect(channel.sent.at(-1)).toMatchObject({
      type: "result",
      status: "failed",
      error: { code: "UNSUPPORTED" },
    });
  });
});
