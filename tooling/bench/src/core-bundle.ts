import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { bundleRuntime, SERVER_ENTRIES } from "../../docker/bundle-runtime.mjs";
import { stageBuiltinPlugins } from "../../docker/stage-plugins.mjs";
import { removePath } from "./fixtures.ts";

/**
 * Builds the Node core as it ships (docs/architecture.md "Runtime bundles") into `target`: one
 * bundled module per process and the built-in plugins, by the code that stages the Docker image.
 * The web app and the licence texts are left out: the benchmark never asks for them. Needs the
 * output of `tsc -b`.
 */
export async function stageCoreBundle(repo: string, target: string): Promise<void> {
  await removePath(target);
  await mkdir(target, { recursive: true });
  // The bundles are ES modules, wherever the work folder lies.
  await writeFile(join(target, "package.json"), '{ "type": "module" }\n');
  await bundleRuntime({ repo, target, entries: SERVER_ENTRIES });
  stageBuiltinPlugins(repo, target);
}
