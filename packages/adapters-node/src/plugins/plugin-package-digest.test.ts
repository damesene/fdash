import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { pluginPackageDigest } from "./plugin-package-digest.ts";

describe("pluginPackageDigest", () => {
  let temp: TempDir;
  beforeEach(() => {
    temp = createTempDir("plugin-digest");
    mkdirSync(join(temp.path, "dist", "vendor"), { recursive: true });
    writeFileSync(join(temp.path, "manifest.json"), "{}");
    writeFileSync(join(temp.path, "dist", "server.js"), "export {};");
    writeFileSync(join(temp.path, "dist", "vendor", "codec.wasm"), "wasm");
  });
  afterEach(() => temp.remove());

  it("changes with the manifest and with any code file, not with other files", async () => {
    const before = await pluginPackageDigest(temp.path);
    expect(before).toMatch(/^[0-9a-f]{64}$/);
    writeFileSync(join(temp.path, "README.md"), "notes");
    writeFileSync(join(temp.path, "dist", "icon.svg"), "<svg/>");
    expect(await pluginPackageDigest(temp.path)).toBe(before);
    writeFileSync(join(temp.path, "dist", "vendor", "codec.wasm"), "wasM");
    const changedWasm = await pluginPackageDigest(temp.path);
    expect(changedWasm).not.toBe(before);
    writeFileSync(join(temp.path, "dist", "extra.mjs"), "");
    expect(await pluginPackageDigest(temp.path)).not.toBe(changedWasm);
    writeFileSync(join(temp.path, "manifest.json"), '{"a":1}');
    expect(await pluginPackageDigest(temp.path)).not.toBe(changedWasm);
  });
});
