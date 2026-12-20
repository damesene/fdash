import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ForkProcessLauncher,
  ForkWorkerPool,
  InProcessEventBus,
  LocalRootRegistry,
  UuidV7IdGenerator,
} from "@fdash/adapters-node";
import { MemoryPlanStore, SqliteDatabase, SqliteJobRepository } from "@fdash/adapters-node/server";
import {
  FakeIdentityProvider,
  FixedAccessPolicy,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash/application/testing";
import { type JobId, OWNER_IDENTITY, unwrap, VfsPath } from "@fdash/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Core, createCore } from "../core/bootstrap.ts";

/**
 * Jobs with real worker processes (brief 15.2, M3 isolation suite): the coordinator, the forked
 * worker pool and the real worker entry run from source on a real temporary directory.
 */
const WORKER_ENTRY = fileURLToPath(new URL("../../../worker/src/main.ts", import.meta.url));
const TEST_TMP = fileURLToPath(new URL("../../../../.test-tmp/", import.meta.url));
const p = (text: string) => unwrap(VfsPath.parseText(text));

describe("jobs in real worker processes", () => {
  let dir: string;
  let database: SqliteDatabase;
  let core: Core;

  beforeEach(async () => {
    mkdirSync(TEST_TMP, { recursive: true });
    dir = mkdtempSync(join(TEST_TMP, "job-isolation-"));
    mkdirSync(join(dir, "media", "docs"), { recursive: true });
    mkdirSync(join(dir, "media", "out"));
    writeFileSync(join(dir, "media", "docs", "a.txt"), "hello");
    const logger = new RecordingLogger();
    const roots = await LocalRootRegistry.open([{ id: "media", path: join(dir, "media"), writable: true }]);
    database = SqliteDatabase.open(join(dir, "fdash.db"));
    const clock = { now: () => Date.now() };
    core = createCore({
      roots,
      identity: new FakeIdentityProvider(),
      access: new FixedAccessPolicy("allow"),
      logger,
      clock,
      ids: new UuidV7IdGenerator(),
      settings: new InMemoryUserSettingsRepository(),
      jobs: new SqliteJobRepository(database),
      plans: new MemoryPlanStore({ clock, ttlMs: 60_000, maxPerUser: 10, maxTotalBytes: 1 << 20 }),
      pool: new ForkWorkerPool({
        launcher: new ForkProcessLauncher(),
        workerEntry: WORKER_ENTRY,
        runtimeArgs: ["--conditions=@fdash/source"],
        describeRoot: (rootId) => roots.describeForWorker(rootId),
        roots,
        logger,
        timers: {
          setTimeout: (callback, ms) => setTimeout(callback, ms),
          clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
          now: () => Date.now(),
        },
        heartbeatIntervalMs: 200,
        heartbeatTimeoutMs: 3_000,
        cancelGraceMs: 1_000,
        killGraceMs: 500,
        verifyCrossDeviceMoveWithChecksum: false,
      }),
      events: new InProcessEventBus(logger),
      limits: {
        maxConcurrent: 4,
        maxConcurrentPerRoot: 2,
        fastLaneSlots: 2,
        maxWriteFileBytes: 1 << 20,
        maxUploadBytes: 1 << 20,
      },
    });
    await core.coordinator.start();
  });

  afterEach(() => {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function finished(id: JobId, timeoutMs = 10_000) {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const view = unwrap(await core.useCases.getJob.execute(OWNER_IDENTITY, id));
      if (["succeeded", "failed", "cancelled"].includes(view.job.status)) return view.job;
      if (Date.now() > until) throw new Error(`Job still ${view.job.status}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  it("copies a file in a worker process and records the job as succeeded", async () => {
    const stored = unwrap(
      await core.useCases.preparePlan.execute(OWNER_IDENTITY, {
        kind: "copy",
        sources: [p("media:/docs/a.txt")],
        targetDir: p("media:/out"),
        conflictPolicy: "ask",
      }),
    );
    const submitted = unwrap(await core.useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id));
    const job = await finished(submitted.job.id);
    expect(job.status).toBe("succeeded");
    expect(readFileSync(join(dir, "media", "out", "a.txt"), "utf8")).toBe("hello");
  }, 20_000);
});
