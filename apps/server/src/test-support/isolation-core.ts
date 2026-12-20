import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ForkProcessLauncher,
  ForkWorkerPool,
  findWorkerOrphans,
  InProcessEventBus,
  killProcessGroup,
  LocalRootRegistry,
  UuidV7IdGenerator,
  WORKER_JOB_ARG,
} from "@fdash/adapters-node";
import { MemoryPlanStore, SqliteDatabase, SqliteJobRepository } from "@fdash/adapters-node/server";
import {
  FakeIdentityProvider,
  FixedAccessPolicy,
  InMemoryBookmarkRepository,
  InMemoryTabSetRepository,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash/application/testing";
import { type JobId, type JobStatus, OWNER_IDENTITY, unwrap } from "@fdash/domain";
import { type Core, createCore } from "../core/bootstrap.ts";

/** The real worker entry, run from TypeScript source like the server under test. */
export const WORKER_ENTRY = fileURLToPath(new URL("../../../worker/src/main.ts", import.meta.url));

export interface IsolationCore {
  readonly core: Core;
  /** What the core and the pool logged, for diagnosing a failed test. */
  readonly logger: RecordingLogger;
  /** Closes the database; the pool's workers must have ended. */
  close(): void;
}

/**
 * A core with SQLite, the forked worker pool and the real worker on `<dir>/media` (writable) and
 * `<dir>/fdash.db`, with short timeouts, for the M3 isolation suite. Also used by the server
 * process the restart test kills.
 */
export async function createIsolationCore(
  dir: string,
  options: { readonly heartbeatTimeoutMs?: number } = {},
): Promise<IsolationCore> {
  const logger = new RecordingLogger();
  const roots = await LocalRootRegistry.open([{ id: "media", path: join(dir, "media"), writable: true }]);
  const database = SqliteDatabase.open(join(dir, "fdash.db"));
  const clock = { now: () => Date.now() };
  const core = createCore({
    roots,
    identity: new FakeIdentityProvider(),
    access: new FixedAccessPolicy("allow"),
    logger,
    clock,
    ids: new UuidV7IdGenerator(),
    settings: new InMemoryUserSettingsRepository(),
    tabSets: new InMemoryTabSetRepository(),
    bookmarks: new InMemoryBookmarkRepository(),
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
      // Long by default: a finished worker must end by itself, never by the heartbeat timeout.
      heartbeatTimeoutMs: options.heartbeatTimeoutMs ?? 30_000,
      cancelGraceMs: 1_000,
      killGraceMs: 500,
      verifyCrossDeviceMoveWithChecksum: false,
      findOrphans: (jobIds) => findWorkerOrphans(WORKER_ENTRY, WORKER_JOB_ARG, jobIds),
      killPid: killProcessGroup,
    }),
    events: new InProcessEventBus(logger),
    limits: {
      maxConcurrent: 4,
      maxConcurrentPerRoot: 2,
      fastLaneSlots: 2,
      maxWriteFileBytes: 1 << 20,
      maxUploadBytes: 1 << 20,
      jobRetentionMs: 30 * 24 * 60 * 60 * 1000,
      draftExpiryMs: 24 * 60 * 60 * 1000,
    },
  });
  await core.coordinator.start();
  return { core, logger, close: () => database.close() };
}

/** Waits until the job reaches one of `statuses`; fails after `timeoutMs`. */
export async function untilStatus(core: Core, id: JobId, statuses: readonly JobStatus[], timeoutMs = 15_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const view = unwrap(await core.useCases.getJob.execute(OWNER_IDENTITY, id));
    if (statuses.includes(view.job.status)) return view;
    if (Date.now() > until)
      throw new Error(`Job is still ${view.job.status}, expected ${statuses.join(" or ")}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
