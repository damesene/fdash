import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { bundleRuntime, PLUGIN_HOST_ENTRY } from "../../docker/bundle-runtime.mjs";
import { stageBuiltinPlugins } from "../../docker/stage-plugins.mjs";
import { removePath } from "./fixtures.ts";

/**
 * Builds what the core needs besides its executable, as it ships, into `target`: the bundled plugin
 * host (docs/architecture.md "Runtime bundles") and the built-in plugins, by the code that stages the Docker image.
 * The web app and the licence texts are left out: the benchmark never asks for them. Needs the
 * output of `tsc -b`.
 */
export async function stageCoreBundle(repo: string, target: string): Promise<void> {
  await removePath(target);
  await mkdir(target, { recursive: true });
  // The bundles are ES modules, wherever the work folder lies.
  await writeFile(join(target, "package.json"), '{ "type": "module" }\n');
  await bundleRuntime({ repo, target, entries: [PLUGIN_HOST_ENTRY] });
  stageBuiltinPlugins(repo, target);
}
