import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_CORE, repositoryServer } from "@fdash-app/dev/repository-core";
import { bundleRuntime, PLUGIN_HOST_ENTRY, SERVER_ENTRIES } from "../../../docker/bundle-runtime.mjs";
import { debugExecutable } from "../../../rust/cargo.mjs";
import type { ConformanceTarget } from "../options.ts";
import { FAULT_TARGET_FOLDER } from "../rust-executables.ts";

export const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));

/** How the command line tells the test processes what they run against. */
export const TARGET_VARIABLE = "FDASH_CONFORMANCE_TARGET";

const RUST_EXECUTABLE = debugExecutable(REPOSITORY);
/** The one of `--faults`, in a folder of its own (`rust-executables.ts`). It is only ever a worker. */
export const FAULT_EXECUTABLE = join(REPOSITORY, FAULT_TARGET_FOLDER, "debug", basename(RUST_EXECUTABLE));
export const NODE_WORKER = join(REPOSITORY, "apps/worker/dist/main.js");

/** The target of this run: the default core when Vitest was started without the command line. */
export function currentTarget(): ConformanceTarget {
  const given = process.env[TARGET_VARIABLE];
  return given === undefined
    ? { core: DEFAULT_CORE, worker: DEFAULT_CORE }
    : (JSON.parse(given) as ConformanceTarget);
}

/** The Node of the plugins and the Node core, and what it must be told to be one. */
export function runtimeOf({ node }: ConformanceTarget): {
  readonly path: string;
  readonly env: Readonly<Record<string, string>>;
} {
  if (node === undefined) return { path: process.execPath, env: {} };
  const libraries = node.libraries === undefined ? {} : { LD_LIBRARY_PATH: node.libraries };
  return { path: node.path, env: node.electron ? { ELECTRON_RUN_AS_NODE: "1" } : libraries };
}

/**
 * How to start the server of a target, with what it must know besides the deployment variables. `app` is the
 * application folder: the repository, or one made by `stageApp`.
 */
export function serverCommand(
  target: ConformanceTarget,
  app: string,
): {
  readonly command: readonly string[];
  readonly env: Readonly<Record<string, string>>;
} {
  const runtime = runtimeOf(target);
  if (target.core === "node") {
    return {
      command: [runtime.path, join(app, "apps/server/dist/main.js")],
      env: { ...runtime.env, ...(target.worker === "rust" ? { FDASH_WORKER_ENTRY: RUST_EXECUTABLE } : {}) },
    };
  }
  // The executable stands in cargo's folder, the plugins and their host in the application folder.
  const rust = repositoryServer("rust", app, target.executable ?? RUST_EXECUTABLE);
  const env = { ...rust.env, ...runtime.env, FDASH_NODE: runtime.path };
  const nodeWorker = { FDASH_WORKER_ENTRY: join(app, "apps/worker/dist/main.js") };
  return { command: rust.command, env: target.worker === "node" ? { ...env, ...nodeWorker } : env };
}

/**
 * Makes an application folder as it ships: one bundle per process of the target (docs/architecture.md
 * "Runtime bundles") and nothing else, so a plugin's process that may read it sees no more than in a release.
 */
export async function stageApp(target: ConformanceTarget, app: string): Promise<void> {
  const entries = target.core === "rust" && target.worker === "rust" ? [PLUGIN_HOST_ENTRY] : SERVER_ENTRIES;
  await mkdir(app, { recursive: true });
  await writeFile(join(app, "package.json"), '{ "type": "module" }\n');
  await bundleRuntime({ repo: REPOSITORY, target: app, entries });
}
