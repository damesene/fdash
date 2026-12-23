import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startCore } from "./composition/start-core.ts";
import { createHttpServer } from "./transport/http/create-http-server.ts";

/**
 * Composition root of the server: the shared core composition (`startCore`) with the HTTP and
 * WebSocket transport.
 */

const env = process.env;
/** The application folder (`<app>`, holding `apps/`, `plugins/` and the dependencies). */
const appDir = fileURLToPath(new URL("../../../", import.meta.url));
const started = await startCore({
  paths: {
    configFile: resolve(env.FDASH_CONFIG ?? "/config/fdash.yaml"),
    appDir,
    builtinPluginsDir: resolve(env.FDASH_BUILTIN_PLUGINS_DIR ?? resolve(appDir, "plugins")),
    pluginHostEntry: resolve(env.FDASH_PLUGIN_HOST_ENTRY ?? resolve(appDir, "apps/plugin-host/dist/main.js")),
    // The built worker entry next to this app (`apps/worker/dist/main.js`, brief 7.1).
    workerEntry: resolve(
      env.FDASH_WORKER_ENTRY ?? fileURLToPath(new URL("../../worker/dist/main.js", import.meta.url)),
    ),
  },
  env,
  version: env.FDASH_VERSION ?? "dev",
  // A restart (brief 8.4) exits with code 75; Docker's restart policy, the dev supervisor and the
  // e2e server start it again.
  exit: (code) => process.exit(code),
});
if (!started.ok) {
  console.error(started.message);
  process.exit(1);
}
const { config, core, events, startId, version, logger } = started.value;

const app = await createHttpServer(core, {
  publicUrl: config.server.publicUrl,
  version,
  osPaths: config.roots.map((root) => root.path),
  ...(env.FDASH_WEB_DIR === undefined ? {} : { staticDir: resolve(env.FDASH_WEB_DIR) }),
  eventSocket: { events, startId },
});
started.value.onShutdown(() => app.close());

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
    started.value.shutdown().then(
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
