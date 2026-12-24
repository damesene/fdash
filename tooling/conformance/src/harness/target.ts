import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ConformanceTarget } from "../options.ts";

export const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));

/** How the command line tells the test processes what they run against. */
export const TARGET_VARIABLE = "FDASH_CONFORMANCE_TARGET";

const RUST_EXECUTABLE = join(
  REPOSITORY,
  "rust/target/debug",
  process.platform === "win32" ? "fdash-server.exe" : "fdash-server",
);

/** The target of this run: the Node core when Vitest was started without the command line. */
export function currentTarget(): ConformanceTarget {
  const given = process.env[TARGET_VARIABLE];
  return given === undefined ? { core: "node", worker: "node" } : (JSON.parse(given) as ConformanceTarget);
}

/** How to start the server of a target, with what it must know besides the deployment variables. */
export function serverCommand(target: ConformanceTarget): {
  readonly command: readonly string[];
  readonly env: Readonly<Record<string, string>>;
} {
  if (target.core === "node") {
    return {
      command: [process.execPath, join(REPOSITORY, "apps/server/dist/main.js")],
      env: target.worker === "rust" ? { FDASH_WORKER_ENTRY: RUST_EXECUTABLE } : {},
    };
  }
  // The executable stands in cargo's folder, the plugins and their host in the repository.
  const env = { FDASH_APP_DIR: REPOSITORY, FDASH_NODE: process.execPath };
  const nodeWorker = { FDASH_WORKER_ENTRY: join(REPOSITORY, "apps/worker/dist/main.js") };
  return { command: [RUST_EXECUTABLE], env: target.worker === "node" ? { ...env, ...nodeWorker } : env };
}
