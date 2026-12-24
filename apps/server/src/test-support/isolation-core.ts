import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ForkProcessLauncher,
  ForkWorkerPool,
  findWorkerOrphans,
  InProcessEventBus,
  killLeftSandboxes,
  killProcessGroup,
  LocalRootRegistry,
  SYSTEM_POOL_TIMERS,
  SystemClock,
  UuidV7IdGenerator,
  WORKER_JOB_ARG,
} from "@fdash-app/adapters-node";
import {
  JsonPluginSettingsRepository,
  MemoryPlanStore,
  SqliteDatabase,
  SqliteJobRepository,
  SqlitePluginKvStore,
} from "@fdash-app/adapters-node/server";
import { type AccessPolicy, type CrashPolicy, PluginStore } from "@fdash-app/application";
import {
  FakeIdentityProvider,
  FixedAccessPolicy,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash-app/application/testing";
import { type Core, createCore, type PluginDependencies } from "@fdash-app/core-api";
import { type JobId, type JobStatus, OWNER_IDENTITY, unwrap } from "@fdash-app/domain";
import {
  nodePluginDependencies,
  type PluginWiringOptions,
  pluginTaskOptions,
} from "../plugins/plugin-dependencies.ts";
import { assertChildrenBuilt } from "./built-entries.ts";

assertChildrenBuilt();
/** Another worker to run the tests with: the executable of the Rust core (docs/testing.md). */
// biome-ignore lint/style/noProcessEnv: test-only choice of the worker the tests run with.
const OTHER_WORKER = process.env.FDASH_TEST_WORKER_ENTRY;
/** The real worker entry, built (`tsc -b`) as production runs it ({@link assertChildrenBuilt}). */
export const WORKER_ENTRY =
  OTHER_WORKER ?? fileURLToPath(new URL("../../../worker/dist/main.js", import.meta.url));
/** The real plugin host entry (also the entry of plugin sandboxes), built. */
export const PLUGIN_HOST_ENTRY = fileURLToPath(new URL("../../../plugin-host/dist/main.js", import.meta.url));
/**
 * Node options of the processes the tests start (workers, plugin hosts and sandboxes). WebAssembly
 * plugins stay on V8's baseline compiler: a process here lives for seconds, and optimising jco's
 * bindings generator in the background cost about a third of a WebAssembly test's CPU time
 * without making it faster (docs/progress/m6-performance.md). Production keeps the default tiers.
 */
export const CHILD_RUNTIME_ARGS: readonly string[] = ["--liftoff-only"];
const DISK_FIXTURE = new URL("../../../worker/src/test-support/disk-fixture.ts", import.meta.url).href;
/** The repository, which a host reads (its code and dependencies). */
const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));

/** The parameters of the disk fixture (`apps/worker/src/test-support/disk-fixture.ts`). */
export type WorkerDisk = Readonly<Record<string, string>>;

export interface IsolationCore {
  readonly core: Core;
  /** What the core and the pool logged, for diagnosing a failed test. */
  readonly logger: RecordingLogger;
  /** Stops plugin hosts and closes the database; the pool's workers must have ended. */
  close(): Promise<void>;
}

/**
 * A core with SQLite, the forked worker pool and the real worker on `<dir>/media` (writable) and
 * `<dir>/fdash.db`, with short timeouts, for the M3 isolation suite. Also used by the server
 * process the restart test kills.
 */
export async function createIsolationCore(
  dir: string,
  options: {
    readonly heartbeatTimeoutMs?: number;
    /** Whether workers call the filesystem synchronously, as they do by default. */
    readonly synchronousFileCalls?: boolean;
    /** Makes the disks of the workers bad, or holds a worker at a rename. */
    readonly workerDisk?: WorkerDisk;
    /** Built-in plugins for the plugin isolation tests; none by default. */
    readonly builtinPluginsDir?: string;
    readonly pluginCallTimeoutMs?: number;
    readonly pluginCrashPolicy?: CrashPolicy;
    /** Extra roots (`<dir>/<id>`), for tests of what a plugin task may read. */
    readonly extraRoots?: readonly string[];
    /** Where a root really is instead of `<dir>/<id>`, for roots that show the same files. */
    readonly rootPaths?: Readonly<Record<string, string>>;
    /** Extra roots declared as following Windows name rules (`windowsNames`, G45). */
    readonly windowsNamesRoots?: readonly string[];
    readonly access?: AccessPolicy;
    /** Heap limit of plugin processes; the configuration's default when absent. */
    readonly pluginMaxHeapMegabytes?: number;
    /** Resident memory above which a plugin host restarts between calls; never by default. */
    readonly pluginRecycleAboveMegabytes?: number;
    /** Rendition wiring (ADR-0034): trusted worker plugins, the cache and the render timeout. */
    readonly renditions?: Pick<
      PluginWiringOptions,
      "trustedWorkerPlugins" | "renditionCache" | "renderTimeoutMs"
    >;
  } = {},
): Promise<IsolationCore> {
  const logger = new RecordingLogger();
  const roots = await LocalRootRegistry.open([
    { id: "media", path: options.rootPaths?.media ?? join(dir, "media"), writable: true },
    ...(options.extraRoots ?? []).map((id) => ({
      id,
      path: options.rootPaths?.[id] ?? join(dir, id),
      writable: true,
      ...(options.windowsNamesRoots?.includes(id) === true ? { windowsNames: true } : {}),
    })),
  ]);
  const database = SqliteDatabase.open(join(dir, "fdash.db"));
  const clock = new SystemClock();
  const pluginSettings = new JsonPluginSettingsRepository(dir);
  const pluginWiring: PluginWiringOptions = {
    configDir: dir,
    builtinDir: options.builtinPluginsDir ?? join(dir, "builtin-plugins"),
    hostEntry: PLUGIN_HOST_ENTRY,
    runtimeArgs: [...CHILD_RUNTIME_ARGS],
    hostReadPaths: [REPOSITORY],
    version: "test",
    logger,
    callTimeoutMs: options.pluginCallTimeoutMs ?? 5_000,
    idleMs: 60_000,
    ...(options.pluginMaxHeapMegabytes === undefined
      ? {}
      : { maxHeapMegabytes: options.pluginMaxHeapMegabytes }),
    ...(options.pluginRecycleAboveMegabytes === undefined
      ? {}
      : { recycleAboveMegabytes: options.pluginRecycleAboveMegabytes }),
    store: new PluginStore({ kv: new SqlitePluginKvStore(database), settings: pluginSettings }),
    settings: pluginSettings,
    ...options.renditions,
  };
  const core = createCore({
    roots,
    identity: new FakeIdentityProvider(),
    access: options.access ?? new FixedAccessPolicy("allow"),
    logger,
    clock,
    ids: new UuidV7IdGenerator(),
    settings: new InMemoryUserSettingsRepository(),
    userData: new InMemoryUserDataStore([]),
    jobs: new SqliteJobRepository(database),
    plans: new MemoryPlanStore({ clock, ttlMs: 60_000, maxPerUser: 10, maxTotalBytes: 1 << 20 }),
    pool: new ForkWorkerPool({
      launcher: new ForkProcessLauncher(),
      workerEntry: WORKER_ENTRY,
      ...workerProcess(options.workerDisk),
      describeRoot: (rootId) => roots.describeForWorker(rootId),
      roots,
      logger,
      timers: SYSTEM_POOL_TIMERS,
      heartbeatIntervalMs: 200,
      // Long by default: a finished worker must end by itself, never by the heartbeat timeout.
      heartbeatTimeoutMs: options.heartbeatTimeoutMs ?? 30_000,
      cancelGraceMs: 1_000,
      killGraceMs: 500,
      verifyCrossDeviceMoveWithChecksum: false,
      synchronousFileCalls: options.synchronousFileCalls ?? true,
      findOrphans: (jobIds) => findWorkerOrphans(WORKER_ENTRY, WORKER_JOB_ARG, jobIds),
      killPid: killProcessGroup,
      killLeftSandboxes: (jobId, workerPid) => killLeftSandboxes(PLUGIN_HOST_ENTRY, jobId, workerPid),
      pluginTasks: pluginTaskOptions(pluginWiring),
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
    plugins: withCrashPolicy(nodePluginDependencies(pluginWiring), options.pluginCrashPolicy),
  });
  unwrap(await core.plugins.load());
  await core.coordinator.start();
  return {
    core,
    logger,
    close: async () => {
      await core.pluginHosts.stopAll();
      database.close();
    },
  };
}

/**
 * How a worker with a bad disk is started. The Rust worker needs its feature `disk-faults` for it and
 * ends at once without, so no test passes on a sound disk (docs/testing.md).
 */
function workerProcess(disk: WorkerDisk | undefined) {
  const query = disk === undefined ? undefined : new URLSearchParams(disk).toString();
  if (OTHER_WORKER !== undefined) {
    // It starts plugin sandboxes with this Node.
    const node = { FDASH_NODE: process.execPath };
    return { runtimeArgs: [], env: query === undefined ? node : { ...node, FDASH_TEST_DISK: query } };
  }
  const fixture = query === undefined ? [] : ["--import", `${DISK_FIXTURE}?${query}`];
  return { runtimeArgs: [...CHILD_RUNTIME_ARGS, ...fixture] };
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

function withCrashPolicy(deps: PluginDependencies, crashPolicy: CrashPolicy | undefined): PluginDependencies {
  return crashPolicy === undefined ? deps : { ...deps, limits: { ...deps.limits, crashPolicy } };
}
