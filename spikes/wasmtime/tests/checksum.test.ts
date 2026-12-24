import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it, vi } from "vitest";
import { endProcesses, processPlugin } from "./process-plugin.ts";

/** The tests of `plugins/checksum` as they are, against the plugin in Rust in wasmtime. */
const PLUGIN = "../../../plugins/checksum/src";
const COMPONENT = fileURLToPath(
  new URL("../../../.test-tmp/plugin-zip/plugins/checksum/dist/server.wasm", import.meta.url),
);

vi.doMock(`${PLUGIN}/server.ts`, () => ({ default: processPlugin(COMPONENT) }));
await import(`${PLUGIN}/server.test.ts`);
afterAll(endProcesses);

it("leaves out only the tests of the digest's own JavaScript class", () => {
  const files = readdirSync(new URL(`${PLUGIN}/`, import.meta.url));
  // What they check of the digest is checked of both plugins in checksum-files.test.ts.
  expect(files.filter((name) => name.endsWith(".test.ts"))).toEqual(["server.test.ts", "sha256.test.ts"]);
});
