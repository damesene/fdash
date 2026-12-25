import { describe, expect, it } from "vitest";
import type { StoredFingerprint } from "./judge.ts";
import { componentProblems, versionsIn, wrongBuild } from "./kept-components.ts";
import { shapeOf } from "./shape.ts";
import { readFingerprints } from "./stored-fingerprints.ts";

const shape = shapeOf({ facts: {}, demands: {}, takes: {}, gives: {}, types: {} });
const stored = (version: string, released: string | null): StoredFingerprint => ({
  folder: "0.6",
  fingerprint: { version, released, shape },
});
const component = (...versions: string[]) =>
  Buffer.from(versions.map((version) => `\0fdash:plugin/kv@${version}\0`).join(""));

const CURRENT = "tooling/wasm-test-plugin/plugin.wasm";
const kept = (version: string) => `packages/contracts/api/plugin/0.6/${version}.wasm`;
const problems = (files: Record<string, Uint8Array>, ...fingerprints: StoredFingerprint[]) =>
  componentProblems(fingerprints, (file) => Promise.resolve(files[file]));

describe("the test plugin of each version of the plugin API", () => {
  it("is there and built for its version", async () => {
    expect(await componentProblems(await readFingerprints("plugin"))).toEqual([]);
  });

  it("lies beside a released fingerprint, and is the current one before", async () => {
    const files = { [kept("0.6.0")]: component("0.6.0"), [CURRENT]: component("0.6.1") };
    expect(await problems(files, stored("0.6.0", "v0.9.0"), stored("0.6.1", null))).toEqual([]);
    expect(await problems({}, stored("0.6.0", "v0.9.0"))).toEqual([
      `${kept("0.6.0")} is missing; the plugin API 0.6.0 needs it.`,
    ]);
  });

  it("is not kept without a release", async () => {
    const files = { [kept("0.6.0")]: component("0.6.0"), [CURRENT]: component("0.6.0") };
    expect(await problems(files, stored("0.6.0", null))).toEqual([
      `${kept("0.6.0")} is there, but no release has 0.6.0: run pnpm api:update.`,
    ]);
  });

  // The host runs an older patch, so nothing else would notice that it was not built again.
  it("is built again when the version rises", async () => {
    expect(await problems({ [CURRENT]: component("0.6.0") }, stored("0.6.1", null))).toEqual([
      `${CURRENT} is built for 0.6.0; the plugin API 0.6.1 needs it.`,
    ]);
  });

  it("names its versions in its imports and exports", () => {
    expect(versionsIn(component("0.6.0", "0.6.0", "0.7.0"))).toEqual(["0.6.0", "0.7.0"]);
    expect(wrongBuild("0.6.0", component())).toBe("is built for no version of the plugin API");
    expect(wrongBuild("0.6.0", component("0.6.0", "0.7.0"))).toBe("is built for 0.6.0, 0.7.0");
  });
});
