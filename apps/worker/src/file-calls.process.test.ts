import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ForkProcessLauncher } from "@fdash-app/adapters-node";
import {
  type SupervisorToWorker,
  SupervisorToWorkerSchema,
  WORKER_PROTOCOL_VERSION,
  type WorkerJob,
  type WorkerToSupervisor,
  WorkerToSupervisorSchema,
} from "@fdash-app/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/** Synchronous file calls in the real worker process (ADR-0039), driven without a supervisor. */
const BASE = fileURLToPath(new URL("../../../.test-tmp/", import.meta.url));
const FIXTURE = new URL("./test-support/disk-fixture.ts", import.meta.url).href;

type Operation = Extract<WorkerJob, { kind: "plan" }>["plan"]["operations"][number];

const path = (...segments: string[]) => ({ rootId: "media", segments });
const COPY: Operation = { type: "copy", from: path("in"), to: path("out") };
const DELETE: Operation = { type: "delete", path: path("in") };

describe("synchronous file calls of a worker", () => {
  let dir: string;
  let media: string;

  beforeEach(() => {
    mkdirSync(BASE, { recursive: true });
    dir = realpathSync.native(mkdtempSync(join(BASE, "file-calls-")));
    media = join(dir, "media");
    mkdirSync(join(media, "in"), { recursive: true });
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function seed(count: number): void {
    for (let index = 0; index < count; index += 1) {
      writeFileSync(join(media, "in", `f${String(index).padStart(5, "0")}`), `content ${index}`);
    }
  }

  interface RunOptions {
    readonly synchronous?: boolean;
    readonly disk?: "forbidden" | "slow";
    readonly heartbeatIntervalMs?: number;
    readonly onMessage?: (message: WorkerToSupervisor, send: (message: SupervisorToWorker) => void) => void;
  }

  /** Runs one plan in a worker of its own and answers everything the worker sent. */
  async function run(operation: Operation, options: RunOptions = {}): Promise<WorkerToSupervisor[]> {
    const loaded =
      options.disk === undefined
        ? []
        : ["--import", `${FIXTURE}?${new URLSearchParams({ disk: options.disk, dir: media }).toString()}`];
    const worker = new ForkProcessLauncher().spawn({
      entry: fileURLToPath(new URL("./main.ts", import.meta.url)),
      runtimeArgs: ["--conditions=@fdash-app/source", ...loaded],
    });
    const messages: WorkerToSupervisor[] = [];
    const send = (message: SupervisorToWorker) => worker.send(SupervisorToWorkerSchema.parse(message));
    try {
      const exited = new Promise<void>((resolve) => worker.onExit(() => resolve()));
      worker.onMessage((raw) => {
        const message = WorkerToSupervisorSchema.parse(raw);
        messages.push(message);
        if (message.type === "ready") send(start(operation, options));
        if (message.type === "stepsIntended") send({ type: "intentsRecorded", batch: message.batch });
        options.onMessage?.(message, send);
      });
      await exited;
    } finally {
      worker.kill("SIGKILL");
    }
    return messages;
  }

  function start(operation: Operation, options: RunOptions): SupervisorToWorker {
    return {
      type: "start",
      protocolVersion: WORKER_PROTOCOL_VERSION,
      heartbeatIntervalMs: options.heartbeatIntervalMs ?? 1_000,
      synchronousFileCalls: options.synchronous ?? true,
      job: {
        kind: "plan",
        id: "job-1",
        attempt: 1,
        plan: {
          id: "plan-1",
          title: "Test",
          origin: { kind: "core" },
          operations: [operation],
          conflictPolicy: "ask",
          requiresConfirmation: false,
        },
        writeFileStreams: [],
        roots: [
          {
            id: "media",
            capabilities: {
              writable: true,
              caseSensitive: process.platform === "linux",
              supportsSymlinks: true,
              supportsPosixPermissions: process.platform !== "win32",
            },
            provider: { type: "local", osPath: media },
          },
        ],
        plugins: [],
        recordedSteps: [],
        verifyCrossDeviceMoveWithChecksum: false,
      },
    };
  }

  const resultOf = (messages: readonly WorkerToSupervisor[]) =>
    messages.find((message) => message.type === "result");
  const isSlowLog = (message: WorkerToSupervisor) =>
    message.type === "log" && message.message.includes("answers slowly");

  it("go on sending heartbeats while thousands of files are deleted", async () => {
    // A delete is one step: nothing of it waits for the supervisor, only the turns let messages out.
    seed(6_000);
    const times: number[] = [];
    let began = 0;
    const messages = await run(DELETE, {
      heartbeatIntervalMs: 20,
      onMessage: (message) => {
        if (message.type === "stepStarted") began = Date.now();
        if (message.type === "heartbeat") times.push(message.ts);
      },
    });
    const ended = Date.now();
    expect(resultOf(messages)).toMatchObject({ status: "succeeded" });
    expect(readdirSync(media)).toEqual([]);
    const during = times.filter((ts) => ts >= began && ts <= ended).length;
    // Due every 20 ms; a tenth of that proves the turns on the busiest machine.
    expect(during).toBeGreaterThanOrEqual(Math.max(2, (ended - began) / 200));
  }, 60_000);

  it("are cancelled at once while many small files are copied", async () => {
    seed(6_000);
    let cancelledAt = 0;
    let endedAt = 0;
    const messages = await run(COPY, {
      onMessage: (message, send) => {
        if (message.type === "stepsDone" && cancelledAt === 0) {
          cancelledAt = Date.now();
          send({ type: "cancel", reason: "test" });
        }
        if (message.type === "result") endedAt = Date.now();
      },
    });
    expect(resultOf(messages)).toMatchObject({ status: "cancelled" });
    expect(endedAt - cancelledAt).toBeLessThan(1_000);
    const copied = readdirSync(join(media, "out"));
    expect(copied.length).toBeLessThan(6_000);
    expect(copied.filter((name) => name.startsWith(".fdash-"))).toEqual([]);
  }, 60_000);

  it("are not made at all when the configuration switches them off", async () => {
    seed(50);
    // The control: with them on, the job meets the disk that forbids them.
    const refused = resultOf(await run(COPY, { disk: "forbidden" }));
    expect(refused).toMatchObject({ status: "failed" });
    const messages = await run(COPY, { disk: "forbidden", synchronous: false });
    expect(resultOf(messages)).toMatchObject({ status: "succeeded" });
    expect(readdirSync(join(media, "out"))).toHaveLength(50);
  }, 60_000);

  it("become asynchronous on a slow disk, which the job log says once", async () => {
    seed(200);
    const messages = await run(COPY, { disk: "slow" });
    expect(resultOf(messages)).toMatchObject({ status: "succeeded" });
    expect(messages.filter(isSlowLog)).toHaveLength(1);
    expect(readdirSync(join(media, "out"))).toHaveLength(200);
  }, 60_000);
});
