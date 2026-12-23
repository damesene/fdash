import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createCoreApi } from "@fdash-app/core-api";
import { createFetchHandler, startCore } from "@fdash-app/server/core-host";
import { ensureDesktopConfig } from "./desktop-config.ts";
import { hostLink } from "./host-link.ts";
import { serveSchemeRequest } from "./scheme-server.ts";
import { serveWindow } from "./window-server.ts";

/**
 * The desktop app's core process (ADR-0006): an Electron utility process (or a plain Node child)
 * running the server's core composition without Fastify. Windows reach it over their channels,
 * URLs over the `fdash:` scheme; workers and plugin hosts are forked from here in Node mode, as by
 * the server. The process exits with 75 to be restarted (brief 8.4) and with 1 when it cannot start.
 */

/** The origin the desktop app serves its page from (`fdash://app/`). */
const APP_ORIGIN = "fdash://app";

const { values } = parseArgs({
  options: {
    "app-dir": { type: "string" },
    "state-dir": { type: "string" },
    version: { type: "string" },
  },
});
const link = hostLink();
if (link === undefined || values["app-dir"] === undefined || values["state-dir"] === undefined) {
  console.error(
    "Usage: core-main.js --app-dir <dir> --state-dir <dir> [--version <v>] (started by the desktop app)",
  );
  process.exit(2);
}
const appDir = resolve(values["app-dir"]);
const configFile = join(resolve(values["state-dir"]), "fdash.yaml");
const version = values.version ?? "dev";

await ensureDesktopConfig(configFile, homedir());
const started = await startCore({
  paths: {
    configFile,
    appDir,
    builtinPluginsDir: join(appDir, "plugins"),
    pluginHostEntry: join(appDir, "apps", "plugin-host", "dist", "main.js"),
    workerEntry: join(appDir, "apps", "worker", "dist", "main.js"),
  },
  // Only the log level may come from the environment: roots and ports are the file's.
  env: { FDASH_LOG_LEVEL: process.env.FDASH_LOG_LEVEL },
  version,
  exit: (code) => process.exit(code),
});
if (!started.ok) {
  console.error(started.message);
  link.report({ type: "failed", message: started.message });
  process.exit(1);
}
const { core, config, clock, events, startId, logger } = started.value;
const api = createCoreApi(core, { version, clock, osPaths: config.roots.map((root) => root.path) });
const handle = createFetchHandler(api, {
  version,
  appOrigin: APP_ORIGIN,
  staticDir: join(appDir, "apps", "web", "dist"),
});
const windowContext = { api, events, startId, version, logger };

const shutdown = () => {
  started.value.shutdown().then(
    () => process.exit(0),
    (error: unknown) => {
      logger.error("Shutdown failed", { error: String(error) });
      process.exit(1);
    },
  );
};

link.onControl((message, port) => {
  if (message.type === "shutdown") {
    shutdown();
    return;
  }
  if (port === undefined) return;
  if (message.type === "window") {
    serveWindow(port, windowContext, message.windowId);
    return;
  }
  void serveSchemeRequest(port, message.request, handle, (error) =>
    logger.error("Scheme request failed", { url: message.request.url, error: String(error) }),
  );
});
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, shutdown);
link.report({ type: "ready", version });
logger.info("fdash desktop core started", { roots: config.roots.length });
