import { rmSync } from "node:fs";
import { join, sep } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { bundleRuntime, PLUGIN_HOST_ENTRY } from "../../docker/bundle-runtime.mjs";

const repo = join(import.meta.dirname, "..", "..", "..");
const target = join(repo, ".test-tmp", `runtime-bundles-${process.pid}`);

/**
 * The npm packages the plugin host may ship. One starts for every plugin and every plugin task, so a library
 * it never calls costs time and memory in each one: `yaml` and `pino` once came in through the index of
 * `adapters-node` (now its `./server` entry). Add a package here only when the process itself uses it.
 */
const ALLOWED = ["@bytecodealliance/jco-transpile", "zod"];

/** `node_modules/.pnpm/zod@4/node_modules/zod` is `zod`. */
function packageName(folder: string): string {
  return folder.slice(folder.lastIndexOf(`node_modules${sep}`) + "node_modules/".length).replaceAll(sep, "/");
}

/** Bundles the output of `tsc -b` exactly as it ships (docs/architecture.md "Runtime bundles"). */
describe("the runtime bundle of the plugin host", () => {
  afterAll(() => rmSync(target, { recursive: true, force: true }));

  it("holds only the npm packages it uses", { timeout: 60_000 }, async () => {
    const folders = await bundleRuntime({ repo, target, entries: [PLUGIN_HOST_ENTRY] });
    expect([...folders].map(packageName).sort()).toEqual(ALLOWED);
  });
});
