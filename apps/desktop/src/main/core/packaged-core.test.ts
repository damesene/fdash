import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { readPackagedCore } from "./packaged-core.ts";

const TMP = resolve(import.meta.dirname, "../../../../../.test-tmp");
let folder: string;

beforeEach(() => {
  mkdirSync(TMP, { recursive: true });
  folder = mkdtempSync(join(TMP, "packaged-core-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

it("reads the version and the core the app was packaged with", async () => {
  writeFileSync(join(folder, "package.json"), '{ "version": "0.9.0", "desktopCore": "rust" }');
  expect(await readPackagedCore(folder)).toEqual({ version: "0.9.0", core: "rust" });
});

it("refuses a package that does not say its core", async () => {
  writeFileSync(join(folder, "package.json"), '{ "version": "0.9.0" }');
  await expect(readPackagedCore(folder)).rejects.toThrow("does not name");
});
