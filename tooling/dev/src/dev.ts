import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createServer, type ViteDevServer } from "vite";
import { cargoVersion } from "../../rust/cargo.mjs";
import { coreBuilds } from "./core-builds.ts";
import { startLeashed } from "./leashed.ts";
import { coreKind } from "./repository-core.ts";
import { onStopSignals } from "./stop-signals.ts";
import { Supervisor } from "./supervisor.ts";
import { watchSources } from "./watch-sources.ts";

/**
 * `pnpm dev [--core node]`: the core and the web app's dev server together. The core is built first and after
 * every change of its sources, and starts again after a good build; the web app updates itself. Everything
 * ends with this process.
 */
const repo = fileURLToPath(new URL("../../..", import.meta.url));
const log = (message: string) => process.stdout.write(`[dev] ${message}\n`);

const { values } = parseArgs({ options: { core: { type: "string" } } });
const kind = coreKind("--core", values.core);
if (kind === "rust" && cargoVersion() === undefined) process.exit(1);

const config = process.env.FDASH_CONFIG ?? join(repo, "config/fdash.yaml");
if (process.env.FDASH_ROOTS === undefined && !existsSync(config))
  log(`No folders to show yet: list them in ${config}, or set FDASH_ROOTS="files=/some/folder:rw"`);

const ending = new AbortController();
const builds = coreBuilds(kind, repo, ending.signal);
let web: ViteDevServer | undefined;
const supervisor = new Supervisor({
  start: () => {
    const { command, env } = builds.server();
    return startLeashed({ command, env: { FDASH_CONFIG: config, ...env } });
  },
  log,
  exit: (code) => void Promise.resolve(web?.close()).finally(() => process.exit(code)),
  development: { build: () => builds.build(), watch: (onChange) => watchSources(builds.sources, onChange) },
});
onStopSignals((fromTerminal) => {
  ending.abort();
  supervisor.stop(fromTerminal);
});

log(`Building the ${kind === "rust" ? "Rust" : "Node"} core; from nothing that takes a few minutes`);
await supervisor.start();
// Only now: while the core is built, every request of an open page would fail in the log.
web = await createServer({ root: join(repo, "apps/web") });
await web.listen();
web.printUrls();
