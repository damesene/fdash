import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { NO_RECORDED_STEPS, type WorkerEvent } from "@fdash-app/application";
import {
  FakeClock,
  InMemoryRootRegistry,
  InMemoryVfs,
  RecordingLogger,
  testPath,
} from "@fdash-app/application/testing";
import { WORKER_PROTOCOL_VERSION } from "@fdash-app/contracts";
import {
  createPlan,
  createPlanJob,
  type JobId,
  type PlanId,
  type RootId,
  type UserId,
  unwrap,
} from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { ForkProcessLauncher } from "./fork-process-launcher.ts";
import { ForkWorkerPool } from "./fork-worker-pool.ts";
import { SYSTEM_POOL_TIMERS } from "./system-pool-timers.ts";

const fixture = fileURLToPath(new URL("../../test-fixtures/ending-worker.mjs", import.meta.url));
const pause = new Int32Array(new SharedArrayBuffer(4));

/** Keeps this process busy, so nothing the worker sends is read meanwhile. */
function beBusy(ms: number): void {
  Atomics.wait(pause, 0, 0, ms);
}

/** Is busy with the worker's first line until the worker has said everything and ended. */
class BusyLogger extends RecordingLogger {
  readonly #marker: string;

  constructor(marker: string) {
    super();
    this.#marker = marker;
  }

  override info(message: string, fields?: Record<string, unknown>): void {
    super.info(message, fields);
    if (message !== "Started") return;
    for (let tries = 0; !existsSync(this.#marker) && tries < 1000; tries += 1) beBusy(10);
    // Time for the system to queue the exit, which Node on Windows then tells before the messages.
    beBusy(200);
  }
}

describe("The end of a worker while the server is busy", () => {
  let dir: TempDir;
  beforeEach(() => {
    dir = createTempDir("exit-order");
  });
  afterEach(() => dir.remove());

  /** What a worker tells whose progress messages keep this process busy for `progressMs` each. */
  async function eventsOf(progressMs: number): Promise<WorkerEvent[]> {
    const marker = join(dir.path, "sent");
    const media = new InMemoryVfs({ rootId: "media" as RootId, clock: new FakeClock(1) });
    const pool = new ForkWorkerPool({
      launcher: new ForkProcessLauncher(),
      workerEntry: fixture,
      env: { FDASH_PROTOCOL_VERSION: String(WORKER_PROTOCOL_VERSION), MARKER: marker },
      describeRoot: (rootId) => ({
        id: rootId,
        capabilities: {
          writable: true,
          caseSensitive: true,
          supportsSymlinks: true,
          supportsPosixPermissions: true,
        },
        provider: { type: "local", osPath: "/unused" },
      }),
      roots: new InMemoryRootRegistry([media]),
      logger: new BusyLogger(marker),
      timers: SYSTEM_POOL_TIMERS,
      heartbeatIntervalMs: 1_000,
      synchronousFileCalls: true,
      heartbeatTimeoutMs: 20_000,
      cancelGraceMs: 5_000,
      killGraceMs: 3_000,
      verifyCrossDeviceMoveWithChecksum: false,
    });
    const plan = createPlan({
      id: "job-1" as PlanId,
      title: "Copy",
      origin: { kind: "core" },
      operations: [{ type: "mkdir", path: testPath("/media/new") }],
      conflictPolicy: "ask",
    });
    const job = createPlanJob({ id: "job-1" as JobId, ownerId: "owner" as UserId, plan, now: 1 });
    const events: WorkerEvent[] = [];
    await new Promise<void>((resolve) => {
      const listener = (event: WorkerEvent) => {
        events.push(event);
        if (event.type === "progress") beBusy(progressMs);
        if (event.type === "exited") resolve();
      };
      unwrap(pool.start({ job, recordedSteps: NO_RECORDED_STEPS }, listener));
    });
    return events;
  }

  it("hears the result a worker sent last before its exit", async () => {
    const events = await eventsOf(0);
    expect(events.filter((event) => event.type === "progress")).toHaveLength(50);
    expect(events.at(-2)).toMatchObject({ type: "result", status: "succeeded" });
    expect(events.at(-1)).toMatchObject({ type: "exited", reason: "completed", exitCode: 0 });
  }, 20_000);

  it("hears it too when it needs seconds for the messages before", async () => {
    const events = await eventsOf(80);
    expect(events.at(-2)).toMatchObject({ type: "result", status: "succeeded" });
    expect(events.at(-1)).toMatchObject({ type: "exited", reason: "completed", exitCode: 0 });
  }, 20_000);
});
