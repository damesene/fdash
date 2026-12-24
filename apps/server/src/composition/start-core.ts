import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  AllowAllAccessPolicy,
  ForkProcessLauncher,
  ForkWorkerPool,
  type ForkWorkerPoolOptions,
  findWorkerOrphans,
  heartbeatIntervalFor,
  InProcessEventBus,
  killLeftoverPluginHosts,
  killLeftSandboxes,
  killProcessGroup,
  LocalRootRegistry,
  PluginHostOwner,
  ProcessExitLifecycle,
  SingleUserIdentityProvider,
  SYSTEM_POOL_TIMERS,
  SystemClock,
  UuidV7IdGenerator,
  WORKER_JOB_ARG,
} from "@fdash-app/adapters-node";
import {
  FsRenditionCache,
  JsonPluginSettingsRepository,
  JsonUserDataStore,
  JsonUserSettingsRepository,
  loadConfig,
  MemoryPlanStore,
  PinoLogger,
  SqliteDatabase,
  SqliteJobRepository,
  SqlitePluginKvStore,
} from "@fdash-app/adapters-node/server";
import { type Clock, type Logger, PluginStore } from "@fdash-app/application";
import { type FdashConfig, USER_DATA_DEFINITIONS } from "@fdash-app/contracts";
import { type Core, createCore } from "@fdash-app/core-api";
import { MAINTENANCE_INTERVAL_MS, scheduleMaintenance } from "../core/maintenance-schedule.ts";
import {
  nodePluginDependencies,
  type PluginWiringOptions,
  pluginTaskOptions,
  trustedWorkerPlugins,
} from "../plugins/plugin-dependencies.ts";

/** Where the core finds its configuration and the programs it starts. */
export interface CorePaths {
  /** `fdash.yaml`; the state files, the job database and the caches live in its folder. */
  readonly configFile: string;
  /** The application folder (holding `apps/`, `plugins/` and the dependencies); plugin hosts may read it. */
  readonly appDir: string;
  readonly builtinPluginsDir: string;
  /** The built plugin host entry (`apps/plugin-host/dist/main.js`). */
  readonly pluginHostEntry: string;
  /** The built worker entry (`apps/worker/dist/main.js`). */
  readonly workerEntry: string;
}

export interface StartCoreOptions {
  readonly paths: CorePaths;
  /** Environment overrides of the configuration (brief 13, `FDASH_*`). */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Build version of the application, announced to clients. */
  readonly version: string;
  /** Ends the process; a restart (brief 8.4) exits with code 75 and the host starts it again. */
  readonly exit: (code: number) => void;
}

/** A wired and started core, ready for a transport (HTTP in apps/server, IPC in apps/desktop). */
export interface StartedCore {
  readonly config: FdashConfig;
  readonly core: Core;
  readonly logger: Logger;
  readonly clock: Clock;
  readonly events: InProcessEventBus;
  /** A new id for every start: a reconnecting client then knows its state is from before (G36). */
  readonly startId: string;
  readonly version: string;
  /** Registers what closes a transport; shutdown closes every transport before the core. */
  onShutdown(close: () => Promise<void>): void;
  /** Ends the core: transports, mounts, plugin hosts, the database. */
  shutdown(): Promise<void>;
}

export type StartCoreResult =
  { readonly ok: true; readonly value: StartedCore } | { readonly ok: false; readonly message: string };

/**
 * How long requests that still run may take to end at a shutdown. Longer ones, such as a download of a large
 * file, are cut off: the service manager that stops fdash does not wait for them either (Docker: 10 s).
 */
const TRANSPORT_GRACE_MS = 5_000;

/** Heap limit of one worker process (P-14); copies stream, so a job needs far less. */
const WORKER_MAX_HEAP_MEGABYTES = 1024;

/**
 * The composition of the core, shared by every composition root (apps/server and the desktop
 * app's core process): reads configuration, chooses the Node adapters, wires the core, loads the
 * plugins and starts the job coordinator and the maintenance timers. Operator mistakes (an
 * invalid configuration or state file, an unwritable folder) are returned as a message.
 */
export async function startCore(options: StartCoreOptions): Promise<StartCoreResult> {
  const { paths, env, version } = options;
  const loaded = await loadConfig({ file: paths.configFile, env });
  if (!loaded.ok) return { ok: false, message: loaded.error.message };
  const config = loaded.config;
  const logger = PinoLogger.create({ level: config.server.logLevel });

  // State files live next to the configuration (`<config>/users/<userId>/settings.json`, brief 13).
  const stateDir = dirname(paths.configFile);
  const settings = new JsonUserSettingsRepository(stateDir);
  // Features' per-user data (ADR-0032): the keys the contracts' registry declares.
  const userData = new JsonUserDataStore({
    folder: stateDir,
    definitions: USER_DATA_DEFINITIONS,
    logger,
    coreFiles: ["settings.json"],
  });
  for (const store of [settings, userData]) {
    const stored = await store.verifyAll();
    // Brief 10.2: an invalid state file stops startup; it is never silently replaced.
    if (!stored.ok)
      return { ok: false, message: `${stored.error.message}: ${JSON.stringify(stored.error.details)}` };
  }

  const clock = new SystemClock();
  // Brief 10.3: the job database lives next to the configuration, on a local disk. The folder may
  // not exist yet on a first start; when it cannot be written, say so clearly.
  let database: SqliteDatabase;
  try {
    await mkdir(stateDir, { recursive: true });
    database = SqliteDatabase.open(join(stateDir, "fdash.db"));
  } catch (error) {
    return {
      ok: false,
      message: `Cannot open the job database in ${stateDir} (it must be a writable folder): ${String(error)}`,
    };
  }
  const roots = await LocalRootRegistry.open(config.roots);
  const pluginKv = new SqlitePluginKvStore(database);
  const pluginSettings = new JsonPluginSettingsRepository(stateDir);
  // Thumbnails and previews (ADR-0034): a cache, so a missing or damaged folder only costs renders.
  const renditionCache = await FsRenditionCache.open({
    dir: join(stateDir, "cache", "renditions"),
    maxBytes: config.renditions.cacheMegabytes * 1024 * 1024,
    clock,
    logger: logger.child({ component: "renditions" }),
  });
  const hostOwner = await PluginHostOwner.ofFolder(stateDir);
  if (hostOwner !== undefined) void endLeftoverHosts(hostOwner, paths.pluginHostEntry, logger);
  const pluginWiring: PluginWiringOptions = {
    configDir: stateDir,
    builtinDir: paths.builtinPluginsDir,
    hostEntry: paths.pluginHostEntry,
    hostReadPaths: [paths.appDir],
    version,
    logger,
    callTimeoutMs: config.plugins.callTimeoutSeconds * 1000,
    idleMs: config.plugins.idleShutdownMinutes * 60_000,
    maxHeapMegabytes: config.plugins.maxHeapMegabytes,
    recycleAboveMegabytes: config.plugins.recycleAboveMegabytes,
    // Plugin key-value data and settings; only the core process writes them (principle 5).
    store: new PluginStore({ kv: pluginKv, settings: pluginSettings }),
    kv: pluginKv,
    settings: pluginSettings,
    clock,
    trustedWorkerPlugins: await trustedWorkerPlugins(paths.builtinPluginsDir),
    renderTimeoutMs: config.renditions.renderTimeoutSeconds * 1000,
    renditionCache,
    ...(hostOwner === undefined ? {} : { hostOwner }),
  };
  const workerEntry = paths.workerEntry;
  const pool = new ForkWorkerPool({
    launcher: new ForkProcessLauncher(),
    workerEntry,
    ...workerProcess(workerEntry),
    describeRoot: (rootId) => roots.describeForWorker(rootId),
    roots,
    logger,
    timers: SYSTEM_POOL_TIMERS,
    // Derived from the timeout, so a short configured timeout never kills a waiting worker (P-9).
    heartbeatIntervalMs: heartbeatIntervalFor(config.jobs.heartbeatTimeoutSeconds * 1000),
    heartbeatTimeoutMs: config.jobs.heartbeatTimeoutSeconds * 1000,
    cancelGraceMs: config.jobs.cancelGraceSeconds * 1000,
    killGraceMs: 3_000,
    verifyCrossDeviceMoveWithChecksum: config.jobs.verifyCrossDeviceMoveWithChecksum,
    synchronousFileCalls: config.jobs.synchronousFileCalls,
    findOrphans: (jobIds) => findWorkerOrphans(workerEntry, WORKER_JOB_ARG, jobIds),
    killPid: killProcessGroup,
    killLeftSandboxes: (jobId, workerPid) => killLeftSandboxes(paths.pluginHostEntry, jobId, workerPid),
    pluginTasks: pluginTaskOptions(pluginWiring),
  });
  const ids = new UuidV7IdGenerator();
  const events = new InProcessEventBus(logger);
  const startId = ids.next();
  const transports: (() => Promise<void>)[] = [];
  const shutdown = async () => {
    // Running jobs stop first, also for a plain `docker stop`: their last steps are saved while the
    // database is open, and no queued job starts any more.
    await core.coordinator.holdQueued(true);
    await core.coordinator.interruptRunning();
    await Promise.all([
      closeTransports(transports, logger),
      core.mounts.dispose().then(() => core.pluginHosts.stopAll()),
    ]);
    database.close();
    renditionCache.close();
  };
  const lifecycle = new ProcessExitLifecycle({ startId, shutdown, exit: options.exit, logger });
  const core = createCore({
    roots,
    identity: new SingleUserIdentityProvider(),
    access: new AllowAllAccessPolicy(),
    logger,
    clock,
    ids,
    settings,
    userData,
    jobs: new SqliteJobRepository(database),
    plans: new MemoryPlanStore({
      clock,
      ttlMs: config.plans.ttlMinutes * 60_000,
      maxPerUser: config.plans.maxPerUser,
      maxTotalBytes: config.plans.maxTotalMegabytes * 1024 * 1024,
    }),
    pool,
    events,
    limits: {
      maxConcurrent: config.jobs.maxConcurrent,
      maxConcurrentPerRoot: config.jobs.maxConcurrentPerRoot,
      fastLaneSlots: config.jobs.fastLaneSlots,
      maxWriteFileBytes: config.plans.maxWriteFileKilobytes * 1024,
      maxUploadBytes: config.uploads.maxFileMegabytes * 1024 * 1024,
      jobRetentionMs: config.jobs.retentionDays * 24 * 60 * 60 * 1000,
      draftExpiryMs: config.jobs.draftExpiryHours * 60 * 60 * 1000,
    },
    plugins: nodePluginDependencies(pluginWiring),
    lifecycle,
  });
  // Brief 10.2: an unreadable plugin state file stops startup like the other state files. Pending
  // package changes are applied first (brief 8.4); discovery reads manifests only; no plugin code
  // runs before its first use.
  const pluginsLoaded = await core.plugins.load();
  if (!pluginsLoaded.ok) {
    database.close();
    renditionCache.close();
    return {
      ok: false,
      message: `${pluginsLoaded.error.message}: ${JSON.stringify(pluginsLoaded.error.details)}`,
    };
  }
  await core.coordinator.start();
  startTimers(core, logger);
  return {
    ok: true,
    value: {
      config,
      core,
      logger,
      clock,
      events,
      startId,
      version,
      onShutdown: (close) => transports.push(close),
      shutdown,
    },
  };
}

/** Closes the transports, whose running requests get {@link TRANSPORT_GRACE_MS} to end. */
async function closeTransports(transports: readonly (() => Promise<void>)[], logger: Logger): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      logger.warn("Requests were cut off by the shutdown");
      resolve();
    }, TRANSPORT_GRACE_MS);
  });
  try {
    await Promise.race([Promise.all(transports.map((close) => close())), limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** Kills the hosts a server that was killed left on this data folder. Nothing waits for it. */
async function endLeftoverHosts(owner: PluginHostOwner, hostEntry: string, logger: Logger): Promise<void> {
  for (const pid of await killLeftoverPluginHosts(owner, hostEntry)) {
    logger.warn("Killed a plugin host left over from a previous run", { pid });
  }
}

/** Maintenance, idle plugin hosts and unused mounts, swept in the background (unref'd timers). */
function startTimers(core: Core, logger: Logger): void {
  // Plan sweep and job pruning at startup and every few minutes (brief 10.3, 10.4).
  scheduleMaintenance(core.maintenance, {
    timers: {
      setInterval: (callback, ms) => setInterval(callback, ms).unref(),
      clearInterval: (handle) => clearInterval(handle as NodeJS.Timeout),
    },
    intervalMs: MAINTENANCE_INTERVAL_MS,
    logger,
  });
  // Idle plugin hosts are stopped (brief 8.4); a sweep every 30 s keeps the overshoot small.
  setInterval(() => void core.pluginHosts.sweepIdle(), 30_000).unref();
  // Mounted archives nobody uses close after their grace period (brief 5.3); then their hosts may idle.
  setInterval(() => void core.mounts.sweep(), 15_000).unref();
}

/**
 * A runaway worker hits its own heap limit and is reported as crashed before it can push the host into swap
 * (P-14); Node's default would scale with the host's memory, per worker. The worker of the Rust core is an
 * executable, which takes no options of Node but must know the Node that runs its plugin sandboxes.
 */
function workerProcess(workerEntry: string): Pick<ForkWorkerPoolOptions, "runtimeArgs" | "env"> {
  return /\.[cm]?js$/.test(workerEntry)
    ? { runtimeArgs: [`--max-old-space-size=${WORKER_MAX_HEAP_MEGABYTES}`] }
    : { env: { FDASH_NODE: process.execPath } };
}
