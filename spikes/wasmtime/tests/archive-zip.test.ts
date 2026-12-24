import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it, vi } from "vitest";
import { endProcesses, processPlugin } from "./process-plugin.ts";

/**
 * The tests of `plugins/archive-zip` as they are, against the plugin in Rust: `server.test.ts` calls
 * the component in wasmtime over the link.
 */
const PLUGIN = "../../../plugins/archive-zip/src";
const COMPONENT = fileURLToPath(
  new URL("../../../.test-tmp/plugin-zip/plugins/archive-zip/dist/server.wasm", import.meta.url),
);

vi.doMock(`${PLUGIN}/server.ts`, () => ({ default: processPlugin(COMPONENT) }));
await import(`${PLUGIN}/server.test.ts`);
afterAll(endProcesses);

it("leaves out no test file of the plugin", () => {
  const files = readdirSync(new URL(`${PLUGIN}/`, import.meta.url));
  expect(files.filter((name) => name.endsWith(".test.ts"))).toEqual(["server.test.ts"]);
});
