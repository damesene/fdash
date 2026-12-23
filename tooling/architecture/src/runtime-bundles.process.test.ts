import { rmSync } from "node:fs";
import { join, sep } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { bundleRuntime, FORKED_ENTRIES } from "../../docker/bundle-runtime.mjs";

const repo = join(import.meta.dirname, "..", "..", "..");
const target = join(repo, ".test-tmp", `runtime-bundles-${process.pid}`);

/**
 * The npm packages each forked process may ship. A worker starts for every job, so a library it
 * never calls costs time and memory in each one: `yaml` and `pino` once came in through the index of
 * `adapters-node` (now its `./server` entry). Add a package here only when the process itself uses it.
 */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  "apps/worker/dist/main.js": ["zod"],
  "apps/plugin-host/dist/main.js": ["@bytecodealliance/jco-transpile", "zod"],
};

/** `node_modules/.pnpm/zod@4/node_modules/zod` is `zod`. */
function packageName(folder: string): string {
  return folder.slice(folder.lastIndexOf(`node_modules${sep}`) + "node_modules/".length).replaceAll(sep, "/");
}

/** Bundles the output of `tsc -b` exactly as it ships (docs/architecture.md "Runtime bundles"). */
describe("the runtime bundles of the forked processes", () => {
  afterAll(() => rmSync(target, { recursive: true, force: true }));

  it.each(FORKED_ENTRIES)("%s holds only the npm packages it uses", { timeout: 60_000 }, async (entry) => {
    const folders = await bundleRuntime({ repo, target, entries: [entry] });
    expect([...folders].map(packageName).sort()).toEqual(ALLOWED[entry]);
  });
});
