import { readdirSync } from "node:fs";
import { afterAll, expect, it, vi } from "vitest";
import { componentPlugin } from "./component-plugin.ts";
import { endProcesses } from "./server-process.ts";

/** The tests of the JavaScript form as they are, against the plugin in Rust. */
const PLUGIN = "../../../plugins/checksum/src";

vi.doMock(`${PLUGIN}/server.ts`, () => ({ default: componentPlugin("checksum") }));
await import(`${PLUGIN}/server.test.ts`);
afterAll(endProcesses);

it("leaves out only the tests of the digest's own JavaScript class", () => {
  const files = readdirSync(new URL(`${PLUGIN}/`, import.meta.url));
  // What they check of the digest is checked of both forms in checksum-files.component.ts.
  expect(files.filter((name) => name.endsWith(".test.ts"))).toEqual(["server.test.ts", "sha256.test.ts"]);
});
