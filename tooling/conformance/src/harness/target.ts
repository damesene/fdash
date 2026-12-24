import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { repositoryServer } from "@fdash-app/dev/repository-core";
import { bundleRuntime, PLUGIN_HOST_ENTRY } from "../../../docker/bundle-runtime.mjs";
import { debugExecutable } from "../../../rust/cargo.mjs";
import type { ConformanceTarget } from "../options.ts";
import { FAULT_TARGET_FOLDER } from "../rust-executables.ts";

export const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));

/** How the command line tells the test processes what they run against. */
export const TARGET_VARIABLE = "FDASH_CONFORMANCE_TARGET";

const EXECUTABLE = debugExecutable(REPOSITORY);
/** The one of `--faults`, in a folder of its own (`rust-executables.ts`). It is only ever a worker. */
export const FAULT_EXECUTABLE = join(REPOSITORY, FAULT_TARGET_FOLDER, "debug", basename(EXECUTABLE));

/** The target of this run: the debug build when Vitest was started without the command line. */
export function currentTarget(): ConformanceTarget {
  const given = process.env[TARGET_VARIABLE];
  return given === undefined ? {} : (JSON.parse(given) as ConformanceTarget);
}

/** The Node of the plugins, and what it must be told to run. */
export function runtimeOf({ node }: ConformanceTarget): {
  readonly path: string;
  readonly env: Readonly<Record<string, string>>;
} {
  if (node === undefined) return { path: process.execPath, env: {} };
  return {
    path: node.path,
    env: node.libraries === undefined ? {} : { LD_LIBRARY_PATH: node.libraries },
  };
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
  const node = runtimeOf(target);
  // The executable stands in cargo's folder, the plugins and their host in the application folder.
  const { command, env } = repositoryServer(app, target.executable ?? EXECUTABLE);
  return { command, env: { ...env, ...node.env, FDASH_NODE: node.path } };
}

/**
 * Makes an application folder as it ships: the bundle of the plugin host (docs/architecture.md
 * "Runtime bundles") and nothing else, so a plugin's process that may read it sees no more than in a release.
 */
export async function stageApp(app: string): Promise<void> {
  await mkdir(app, { recursive: true });
  await writeFile(join(app, "package.json"), '{ "type": "module" }\n');
  await bundleRuntime({ repo: REPOSITORY, target: app, entries: [PLUGIN_HOST_ENTRY] });
}
