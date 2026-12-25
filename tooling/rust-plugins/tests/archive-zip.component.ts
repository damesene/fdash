import { readdirSync } from "node:fs";
import { afterAll, expect, it, vi } from "vitest";
import { componentPlugin } from "./component-plugin.ts";
import { endProcesses } from "./server-process.ts";

/**
 * The tests of `plugins/archive-zip` as they are, against the plugin in Rust.
 */
const PLUGIN = "../../../plugins/archive-zip/src";

vi.doMock(`${PLUGIN}/server.ts`, () => ({ default: componentPlugin("archive-zip") }));
await import(`${PLUGIN}/server.test.ts`);
afterAll(endProcesses);

it("leaves out no test file of the plugin", () => {
  const files = readdirSync(new URL(`${PLUGIN}/`, import.meta.url));
  expect(files.filter((name) => name.endsWith(".test.ts"))).toEqual(["server.test.ts"]);
});
