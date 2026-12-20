import { dirname, join, resolve } from "node:path";
import {
  AllowAllAccessPolicy,
  InProcessEventBus,
  JsonUserSettingsRepository,
  LocalRootRegistry,
  loadConfig,
  PinoLogger,
  SingleUserIdentityProvider,
  SystemClock,
  UuidV7IdGenerator,
} from "@fdash/adapters-node";
import { MemoryPlanStore, SqliteDatabase, SqliteJobRepository } from "@fdash/adapters-node/server";
import type { WorkerPool } from "@fdash/application";
import { domainError, err } from "@fdash/domain";
import { createCore } from "./core/bootstrap.ts";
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
const stored = await settings.verifyAll();
if (!stored.ok) {
  // Brief 10.2: an invalid state file stops startup; it is never silently replaced.
  console.error(`${stored.error.message}: ${JSON.stringify(stored.error.details)}`);
  process.exit(1);
}

const clock = new SystemClock();
// Brief 10.3: the job database lives next to the configuration, on a local disk.
const database = SqliteDatabase.open(join(dirname(configFile), "fdash.db"));
// Replaced by the forked worker pool in M3 item 6; until then jobs fail to start with this error.
const pool: WorkerPool = {
  start: () => err(domainError("IO_ERROR", "Job workers are not available in this build yet")),
  cleanupOrphans: async () => undefined,
};
const core = createCore({
  roots: await LocalRootRegistry.open(config.roots),
  identity: new SingleUserIdentityProvider(),
  access: new AllowAllAccessPolicy(),
  logger,
  clock,
  ids: new UuidV7IdGenerator(),
  settings,
  jobs: new SqliteJobRepository(database),
  plans: new MemoryPlanStore({
    clock,
    ttlMs: config.plans.ttlMinutes * 60_000,
    maxPerUser: config.plans.maxPerUser,
    maxTotalBytes: config.plans.maxTotalMegabytes * 1024 * 1024,
  }),
  pool,
  events: new InProcessEventBus(logger),
  limits: {
    maxConcurrent: config.jobs.maxConcurrent,
    maxConcurrentPerRoot: config.jobs.maxConcurrentPerRoot,
    fastLaneSlots: config.jobs.fastLaneSlots,
    maxWriteFileBytes: config.plans.maxWriteFileKilobytes * 1024,
  },
});
await core.coordinator.start();

const app = await createHttpServer(core, {
  publicUrl: config.server.publicUrl,
  version: env.FDASH_VERSION ?? "dev",
  osPaths: config.roots.map((root) => root.path),
  ...(env.FDASH_WEB_DIR === undefined ? {} : { staticDir: resolve(env.FDASH_WEB_DIR) }),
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
    app.close().then(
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
