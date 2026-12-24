import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { readPackagedVersion } from "./packaged-version.ts";

const TMP = resolve(import.meta.dirname, "../../../../../.test-tmp");
let folder: string;

beforeEach(() => {
  mkdirSync(TMP, { recursive: true });
  folder = mkdtempSync(join(TMP, "packaged-version-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

it("reads the version of the core the app was packaged with", async () => {
  writeFileSync(join(folder, "package.json"), '{ "version": "0.9.0" }');
  expect(await readPackagedVersion(folder)).toBe("0.9.0");
});

it("refuses a package that does not say its version", async () => {
  writeFileSync(join(folder, "package.json"), '{ "name": "fdash" }');
  await expect(readPackagedVersion(folder)).rejects.toThrow("does not name");
});
