import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AllowAllAccessPolicy,
  ForkProcessLauncher,
  ForkWorkerPool,
  findWorkerOrphans,
  heartbeatIntervalFor,
  InProcessEventBus,
  JsonUserDataStore,
  JsonUserSettingsRepository,
  killProcessGroup,
  LocalRootRegistry,
  loadConfig,
  PinoLogger,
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
  MemoryPlanStore,
  SqliteDatabase,
  SqliteJobRepository,
  SqlitePluginKvStore,
} from "@fdash-app/adapters-node/server";
import { PluginStore } from "@fdash-app/application";
import { USER_DATA_DEFINITIONS } from "@fdash-app/contracts";
import { createCore } from "@fdash-app/core-api";
import { MAINTENANCE_INTERVAL_MS, scheduleMaintenance } from "./core/maintenance-schedule.ts";
import {
  nodePluginDependencies,
  type PluginWiringOptions,
  pluginTaskOptions,
  trustedWorkerPlugins,
} from "./plugins/plugin-dependencies.ts";
import { createHttpServer } from "./transport/http/create-http-server.ts";

/**
 * Composition root of the server: reads configuration, chooses the Node adapters, wires the core
 * and starts the HTTP transport.
 */

const env = process.env;
const configFile = resolve(env.FDASH_CONFIG ?? "/config/fdash.yaml");
const loaded = await loadConfig({ file: configFile, env });
if (!loaded.ok) {
  console.error(loaded.error.message);
  process.exit(1);
}
const config = loaded.config;
const logger = PinoLogger.create({ level: config.server.logLevel });

// State files live next to the configuration (`/config/users/<userId>/settings.json`, brief 13).
const settings = new JsonUserSettingsRepository(dirname(configFile));
// Features' per-user data (ADR-0032): the keys the contracts' registry declares.
const userData = new JsonUserDataStore({
  folder: dirname(configFile),
  definitions: USER_DATA_DEFINITIONS,
  logger,
  coreFiles: ["settings.json"],
});
for (const store of [settings, userData]) {
  const stored = await store.verifyAll();
  if (!stored.ok) {
    // Brief 10.2: an invalid state file stops startup; it is never silently replaced.
    console.error(`${stored.error.message}: ${JSON.stringify(stored.error.details)}`);
    process.exit(1);
  }
}

const clock = new SystemClock();
// Brief 10.3: the job database lives next to the configuration, on a local disk. The folder may not
// exist yet on a first start without a configuration file; it cannot be written, say so clearly.
const stateDir = dirname(configFile);
let database: SqliteDatabase;
try {
  mkdirSync(stateDir, { recursive: true });
  database = SqliteDatabase.open(join(stateDir, "fdash.db"));
} catch (error) {
  console.error(
    `Cannot open the job database in ${stateDir} (it must be a writable folder): ${String(error)}`,
  );
  process.exit(1);
}
const roots = await LocalRootRegistry.open(config.roots);
/** The application folder (`<app>`, holding `apps/`, `plugins/` and the dependencies). */
const appDir = fileURLToPath(new URL("../../../", import.meta.url));
const version = env.FDASH_VERSION ?? "dev";
const pluginKv = new SqlitePluginKvStore(database);
const pluginSettings = new JsonPluginSettingsRepository(stateDir);
// Thumbnails and previews (ADR-0034): a cache, so a missing or damaged folder only costs renders.
const renditionCache = await FsRenditionCache.open({
  dir: join(stateDir, "cache", "renditions"),
  maxBytes: config.renditions.cacheMegabytes * 1024 * 1024,
  clock,
  logger: logger.child({ component: "renditions" }),
});
const builtinPluginsDir = resolve(env.FDASH_BUILTIN_PLUGINS_DIR ?? join(appDir, "plugins"));
const pluginWiring: PluginWiringOptions = {
  configDir: stateDir,
  builtinDir: builtinPluginsDir,
  hostEntry: resolve(env.FDASH_PLUGIN_HOST_ENTRY ?? join(appDir, "apps", "plugin-host", "dist", "main.js")),
  hostReadPaths: [appDir],
  version,
  logger,
  callTimeoutMs: config.plugins.callTimeoutSeconds * 1000,
  idleMs: config.plugins.idleShutdownMinutes * 60_000,
  maxHeapMegabytes: config.plugins.maxHeapMegabytes,
  recycleAboveMegabytes: config.plugins.recycleAboveMegabytes,
  // Plugin key-value data and settings; only the server writes them (principle 5).
  store: new PluginStore({ kv: pluginKv, settings: pluginSettings }),
  kv: pluginKv,
  settings: pluginSettings,
  clock,
  trustedWorkerPlugins: await trustedWorkerPlugins(builtinPluginsDir),
  renderTimeoutMs: config.renditions.renderTimeoutSeconds * 1000,
  renditionCache,
};
/** Heap limit of one worker process (P-14); copies stream, so a job needs far less. */
const WORKER_MAX_HEAP_MEGABYTES = 1024;
// The built worker entry next to this app (`apps/worker/dist/main.js`, brief 7.1).
const workerEntry = resolve(
  env.FDASH_WORKER_ENTRY ?? fileURLToPath(new URL("../../worker/dist/main.js", import.meta.url)),
);
const pool = new ForkWorkerPool({
  launcher: new ForkProcessLauncher(),
  workerEntry,
  // A runaway worker hits its own heap limit and is reported as crashed before it can push the host
  // into swap (P-14); Node's default would scale with the host's memory, per worker.
  runtimeArgs: [`--max-old-space-size=${WORKER_MAX_HEAP_MEGABYTES}`],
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
  findOrphans: (jobIds) => findWorkerOrphans(workerEntry, WORKER_JOB_ARG, jobIds),
  killPid: killProcessGroup,
  pluginTasks: pluginTaskOptions(pluginWiring),
});
const ids = new UuidV7IdGenerator();
const events = new InProcessEventBus(logger);
// A new id for every start: a reconnecting client then knows its state is from before (G36).
const startId = ids.next();
/** Ends the server: HTTP and WebSocket connections, mounts, plugin hosts, the database. */
const shutdown = async () => {
  await Promise.all([app.close(), core.mounts.dispose().then(() => core.pluginHosts.stopAll())]);
  database.close();
  renditionCache.close();
};
// A restart (brief 8.4) shuts down and exits with code 75; Docker's restart policy, the dev
// supervisor and the e2e server start it again.
const lifecycle = new ProcessExitLifecycle({
  startId,
  shutdown,
  exit: (code) => process.exit(code),
  logger,
});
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
// package changes are applied first (brief 8.4); discovery reads manifests only; no plugin code runs
// before its first use.
const pluginsLoaded = await core.plugins.load();
if (!pluginsLoaded.ok) {
  console.error(`${pluginsLoaded.error.message}: ${JSON.stringify(pluginsLoaded.error.details)}`);
  process.exit(1);
}
await core.coordinator.start();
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

const app = await createHttpServer(core, {
  publicUrl: config.server.publicUrl,
  version,
  osPaths: config.roots.map((root) => root.path),
  ...(env.FDASH_WEB_DIR === undefined ? {} : { staticDir: resolve(env.FDASH_WEB_DIR) }),
  eventSocket: { events, startId },
});

if (!isLoopback(config.server.host)) {
  logger.warn(
    "fdash has no authentication and listens on a non-loopback address. It must only be reachable through a reverse proxy that authenticates users (for example Authelia). Never publish its port directly.",
    { host: config.server.host },
  );
}
if (config.server.publicUrl === null) {
  logger.warn("server.publicUrl is not set; the Origin check compares against the Host header.");
}

await app.listen({ host: config.server.host, port: config.server.port });
logger.info("fdash started", {
  host: config.server.host,
  port: config.server.port,
  roots: config.roots.length,
});

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    logger.info("Shutting down", { signal });
    shutdown().then(
      () => process.exit(0),
      (error: unknown) => {
        logger.error("Shutdown failed", { error: String(error) });
        process.exit(1);
      },
    );
  });
}

function isLoopback(host: string): boolean {
  const bare = host.replace(/^\[(.*)\]$/, "$1").toLowerCase();
  return bare === "localhost" || bare === "::1" || bare.startsWith("127.") || bare.startsWith("::ffff:127.");
}
