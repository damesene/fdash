import { createHash } from "node:crypto";
import {
  createTransportPair,
  FakeClock,
  InMemoryRootRegistry,
  InMemoryVfs,
  testPath as p,
} from "@fdash-app/application/testing";
import { WORKER_PROTOCOL_VERSION, WorkerToSupervisorSchema } from "@fdash-app/contracts";
import { toPathDto } from "@fdash-app/core-api/wire";
import { unwrap } from "@fdash-app/domain";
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

/** The worker talks over one end of an in-memory transport; the test plays the supervisor. */
function setup() {
  const [supervisor, worker] = createTransportPair();
  const sent: { type: string; [key: string]: unknown }[] = [];
  supervisor.onMessage((raw) => {
    const message = WorkerToSupervisorSchema.parse(raw);
    sent.push(message);
    // The supervisor stores the steps about to begin and lets the worker go on.
    if (message.type === "stepsIntended") supervisor.send({ type: "intentsRecorded", batch: message.batch });
  });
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
    openStream: () => supervisor.openStream(),
  };
  return { channel, timers, exits, settle, media };
}

function startPlan(
  operations: unknown[],
  conflictPolicy = "ask",
  writeFileStreams: { operationIndex: number; stream: number }[] = [],
) {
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
      writeFileStreams,
      plugins: [],
      recordedSteps: [],
      verifyCrossDeviceMoveWithChecksum: false,
    },
    heartbeatIntervalMs: 2000,
    synchronousFileCalls: true,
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
    await channel.deliver({ type: "start", protocolVersion: WORKER_PROTOCOL_VERSION });
    expect(exits).toEqual([WORKER_EXIT_CODES.protocolError]);
    await settle();
    expect(channel.sent.at(-1)).toMatchObject({ type: "log", level: "error" });
  });

  it("fails a job from a supervisor of another protocol version as incompatible", async () => {
    const { channel, exits } = setup();
    await channel.deliver({ ...startPlan([]), protocolVersion: WORKER_PROTOCOL_VERSION + 1 });
    expect(exits).toEqual([WORKER_EXIT_CODES.protocolError]);
    // The same detail types as the pool reports when it notices the mismatch (R-B5).
    expect(channel.sent.at(-1)).toMatchObject({
      type: "result",
      status: "failed",
      error: {
        code: "UNSUPPORTED",
        details: {
          reason: "incompatibleWorkerProtocol",
          workerVersion: String(WORKER_PROTOCOL_VERSION),
          serverVersion: String(WORKER_PROTOCOL_VERSION + 1),
        },
      },
    });
  });

  it("runs a plan: progress, the step started with its partial file, steps, result, timers stopped", async () => {
    const { channel, timers, exits, media } = setup();
    await channel.deliver(startPlan([copy("/media/a.txt", "/media/out/a.txt")]));
    const types = channel.sent.map((message) => message.type);
    expect(types[0]).toBe("ready");
    expect(types).toContain("progress");
    expect(types.slice(-2)).toEqual(["stepsDone", "result"]);
    expect(channel.sent.find((message) => message.type === "stepStarted")).toMatchObject({
      ref: "0:",
      partial: { rootId: "media", segments: ["out", ".fdash-partial-j1-1"] },
    });
    expect(channel.sent.at(-1)).toEqual({ type: "result", status: "succeeded" });
    expect(unwrap(await media.stat(p("/media/out/a.txt"))).size).toBe(4);
    expect(timers.active.size).toBe(0);
    expect(exits).toEqual([WORKER_EXIT_CODES.completed]);
  });

  it("writes a writeFile operation's content that arrives on a binary stream, not in the plan (P-13)", async () => {
    const { channel, media, settle } = setup();
    const stream = channel.openStream();
    const write = {
      type: "writeFile",
      path: toPathDto(p("/media/out/movie.nfo")),
      size: 5,
      sha256: createHash("sha256").update("hello").digest("hex"),
    };
    await channel.deliver(startPlan([write], "ask", [{ operationIndex: 0, stream: stream.id }]));
    // The worker waits for the content before it runs anything.
    expect(channel.sent.map((message) => message.type)).toEqual(["ready"]);
    await stream.write(new TextEncoder().encode("hel"));
    await stream.write(new TextEncoder().encode("lo"));
    await stream.end();
    await settle();
    expect(channel.sent.find((message) => message.type === "result")).toEqual({
      type: "result",
      status: "succeeded",
    });
    expect(media.readText("/out/movie.nfo")).toBe("hello");
  });

  it.each([
    ["does not match its digest", "world", [{ operationIndex: 0, stream: 0 }]],
    ["is longer than announced", "hello!", [{ operationIndex: 0, stream: 0 }]],
    ["has no stream", "hello", []],
  ])("fails a writeFile operation whose content %s, writing nothing", async (_case, text, streams) => {
    const { channel, media, settle } = setup();
    const stream = channel.openStream();
    const write = {
      type: "writeFile",
      path: toPathDto(p("/media/out/movie.nfo")),
      size: 5,
      sha256: createHash("sha256").update("hello").digest("hex"),
    };
    await channel.deliver(
      startPlan(
        [write],
        "ask",
        streams.map((entry) => ({ ...entry, stream: stream.id })),
      ),
    );
    await stream.write(new TextEncoder().encode(text));
    await stream.end();
    await settle();
    expect(channel.sent.find((message) => message.type === "result")).toMatchObject({
      type: "result",
      status: "failed",
      error: { code: "PROTOCOL_ERROR" },
    });
    expect(media.exists("/out/movie.nfo")).toBe(false);
  });

  it("asks about a conflict and continues with the answer", async () => {
    const { channel, media } = setup();
    media.seedFile("/out/a.txt", "old");
    await channel.deliver(startPlan([copy("/media/a.txt", "/media/out/a.txt")]));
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
    expect(unwrap(await media.stat(p("/media/out/a.txt"))).size).toBe(4);
  });

  it("is cancelled while it waits for an answer", async () => {
    const { channel, exits } = setup();
    await channel.deliver(startPlan([copy("/media/a.txt", "/media/b.txt")]));
    expect(channel.sent.at(-1)?.type).toBe("question");
    await channel.deliver({ type: "cancel", reason: "user" });
    expect(channel.sent.at(-1)).toEqual({ type: "result", status: "cancelled" });
    expect(exits).toEqual([WORKER_EXIT_CODES.completed]);
  });

  it("reports a failed step with its error and a summary of skipped items", async () => {
    const { channel } = setup();
    await channel.deliver(
      startPlan(
        [copy("/media/a.txt", "/media/b.txt"), copy("/media/missing.txt", "/media/out/m.txt")],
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

  it("asks for further pages of recorded steps and runs only after the last one", async () => {
    const { channel, media } = setup();
    const plan = startPlan([
      copy("/media/a.txt", "/media/out/a.txt"),
      copy("/media/b.txt", "/media/out/b.txt"),
    ]);
    await channel.deliver({
      ...plan,
      job: { ...plan.job, recordedSteps: [{ ref: "0:", status: "done" }], moreRecordedSteps: true },
    });
    expect(channel.sent.map((message) => message.type)).toEqual(["ready", "nextRecordedSteps"]);
    await channel.deliver({ type: "recordedSteps", steps: [{ ref: "1:", status: "done" }], more: false });
    expect(channel.sent.at(-1)).toEqual({ type: "result", status: "succeeded" });
    expect(channel.sent.some((message) => message.type === "stepStarted")).toBe(false);
    expect(unwrap(await media.list(p("/media/out"))).entries).toEqual([]);
  });

  it("removes partial files of interrupted jobs in a cleanup job", async () => {
    const { channel, media, exits } = setup();
    media.seedFile("/out/.fdash-partial-old-3", "half").seedFile("/out/.fdash-partial-other-3", "keep");
    media.seedFile("/left/.fdash-partial-old-4", "known").seedFile("/left/.fdash-partial-old-5", "keep");
    const plan = startPlan([]);
    await channel.deliver({
      ...plan,
      job: {
        kind: "cleanup",
        id: "cleanup-1",
        attempt: 1,
        roots: plan.job.roots,
        jobs: [
          {
            jobId: "old",
            places: [{ dir: toPathDto(p("/media/out")), deep: false }],
            files: [toPathDto(p("/media/left/.fdash-partial-old-4"))],
          },
        ],
      },
    });
    expect(channel.sent.at(-2)).toMatchObject({
      type: "log",
      fields: { interruptedJobId: "old", removed: 2 },
    });
    expect(media.exists("/left/.fdash-partial-old-4")).toBe(false);
    expect(media.exists("/left/.fdash-partial-old-5")).toBe(true);
    expect(channel.sent.at(-1)).toEqual({ type: "result", status: "succeeded" });
    expect(unwrap(await media.list(p("/media/out"))).entries.map((entry) => entry.name)).toEqual([
      ".fdash-partial-other-3",
    ]);
    expect(exits).toEqual([WORKER_EXIT_CODES.completed]);
  });

  it("refuses recorded steps it did not ask for", async () => {
    const { channel, exits } = setup();
    await channel.deliver({ type: "recordedSteps", steps: [], more: false });
    expect(exits).toEqual([WORKER_EXIT_CODES.protocolError]);
  });

  it("confirms a cancel that arrives before the job starts", async () => {
    const { channel, exits } = setup();
    await channel.deliver({ type: "cancel", reason: "user" });
    expect(channel.sent.at(-1)).toEqual({ type: "result", status: "cancelled" });
    expect(exits).toEqual([0]);
  });

  it("fails a plugin task as unsupported when the worker cannot start sandboxes", async () => {
    const { channel } = setup();
    await channel.deliver({
      type: "start",
      protocolVersion: WORKER_PROTOCOL_VERSION,
      job: {
        id: "j1",
        kind: "pluginTask",
        attempt: 1,
        task: { pluginId: "p", taskName: "t", input: null },
        plugin: { id: "p", version: "1.0.0", directory: "/plugins/p", serverEntry: "server.js" },
        caller: { userId: "owner", displayName: "Owner" },
        roots: [],
        network: [],
        sandbox: { entry: "/app/plugin-host.js", runtimeArgs: [], readPaths: ["/app"] },
        hello: { hostVersion: "test", sdkVersions: ["0.1.0"], capabilities: ["tasks"] },
      },
      heartbeatIntervalMs: 2000,
      synchronousFileCalls: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channel.sent.at(-1)).toMatchObject({
      type: "result",
      status: "failed",
      error: { code: "UNSUPPORTED" },
    });
  });
});
