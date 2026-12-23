import { readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { probeWritableRoot } from "./local-root-registry.ts";
import { probeNameRules } from "./probe-name-rules.ts";

describe("probeNameRules (real directory)", () => {
  let temp: TempDir;

  beforeEach(() => {
    temp = createTempDir("name-rules");
  });

  afterEach(() => temp.remove());

  // The test directory is on a Linux file system: it takes `<`, `?` and bytes that are not UTF-8.
  it.runIf(process.platform === "linux")("finds no Windows rules on a Linux file system", async () => {
    expect(await probeNameRules(temp.path)).toEqual({});
  });

  it("probes name rules with the other capabilities of a writable root and leaves nothing behind", async () => {
    const probed = await probeWritableRoot(temp.path);
    expect(probed.nameRules).toBeDefined();
    if (process.platform === "linux") expect(probed.nameRules).toEqual({});
    expect(readdirSync(temp.path)).toEqual([]);
  });
});
