import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unwrap } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { JsonPluginSettingsRepository } from "./json-plugin-settings-repository.ts";

describe("JsonPluginSettingsRepository", () => {
  let temp: TempDir;

  beforeEach(() => {
    temp = createTempDir("plugin-settings");
  });
  afterEach(() => temp.remove());

  it("starts empty, merges updates and writes a versioned file per plugin", async () => {
    const settings = new JsonPluginSettingsRepository(temp.path);
    expect(unwrap(await settings.get("checksum"))).toEqual({});
    unwrap(await settings.update("checksum", { algorithm: "sha256" }));
    expect(unwrap(await settings.update("checksum", { verbose: true }))).toEqual({
      algorithm: "sha256",
      verbose: true,
    });
    const file = join(temp.path, "plugin-data", "checksum", "settings.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      schemaVersion: 1,
      values: { algorithm: "sha256", verbose: true },
    });
    expect(unwrap(await new JsonPluginSettingsRepository(temp.path).get("checksum"))).toEqual({
      algorithm: "sha256",
      verbose: true,
    });
  });

  it("refuses an invalid plugin id and reports an unreadable file without replacing it", async () => {
    const settings = new JsonPluginSettingsRepository(temp.path);
    const invalid = await settings.get("../escape");
    expect(invalid.ok).toBe(false);
    unwrap(await settings.update("checksum", { a: 1 }));
    const file = join(temp.path, "plugin-data", "checksum", "settings.json");
    writeFileSync(file, "{ broken");
    const broken = await settings.update("checksum", { a: 2 });
    expect(broken.ok ? undefined : broken.error.code).toBe("IO_ERROR");
    expect(readFileSync(file, "utf8")).toBe("{ broken");
  });
});
