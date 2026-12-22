import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
    expect(unwrap(await settings.get("checksum"))).toEqual({ value: {}, revision: 0 });
    unwrap(await settings.update("checksum", { set: { algorithm: "sha256", old: 1 }, remove: [] }, 0));
    expect(unwrap(await settings.update("checksum", { set: { verbose: true }, remove: ["old"] }, 1))).toEqual(
      { value: { algorithm: "sha256", verbose: true }, revision: 2 },
    );
    const file = join(temp.path, "plugin-data", "checksum", "settings.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      schemaVersion: 2,
      revision: 2,
      values: { algorithm: "sha256", verbose: true },
    });
    expect(unwrap(await new JsonPluginSettingsRepository(temp.path).get("checksum"))).toEqual({
      value: { algorithm: "sha256", verbose: true },
      revision: 2,
    });
  });

  it("refuses a change based on an old revision and writes nothing", async () => {
    const settings = new JsonPluginSettingsRepository(temp.path);
    unwrap(await settings.update("checksum", { set: { a: 1 }, remove: [] }, 0));
    const stale = await settings.update("checksum", { set: { a: 2 }, remove: [] }, 0);
    expect(stale.ok ? undefined : stale.error).toMatchObject({
      code: "CONFLICT",
      details: { currentRevision: 1 },
    });
    expect(unwrap(await settings.get("checksum"))).toEqual({ value: { a: 1 }, revision: 1 });
  });

  it("reads a version 1 file as revision 1", async () => {
    const folder = join(temp.path, "plugin-data", "movies");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "settings.json"), JSON.stringify({ schemaVersion: 1, values: { year: 1 } }));
    expect(unwrap(await new JsonPluginSettingsRepository(temp.path).get("movies"))).toEqual({
      value: { year: 1 },
      revision: 1,
    });
  });

  it("refuses an invalid plugin id and reports an unreadable file without replacing it", async () => {
    const settings = new JsonPluginSettingsRepository(temp.path);
    const invalid = await settings.get("../escape");
    expect(invalid.ok).toBe(false);
    unwrap(await settings.update("checksum", { set: { a: 1 }, remove: [] }, 0));
    const file = join(temp.path, "plugin-data", "checksum", "settings.json");
    writeFileSync(file, "{ broken");
    const broken = await settings.update("checksum", { set: { a: 2 }, remove: [] }, 1);
    expect(broken.ok ? undefined : broken.error.code).toBe("IO_ERROR");
    expect(readFileSync(file, "utf8")).toBe("{ broken");
  });

  // V8 quotes the text around a JSON syntax error; that text must not reach the API (M5-28).
  it.each([
    ['{"apiKey": sk-secret123}'],
    ['{"schemaVersion": 2, "revision": 1, "values": {"apiKey": "sk-secret123"}, }'],
    ['{"schemaVersion": 2, "revision": "sk-secret123", "values": {}}'],
  ])("reports a broken file %s without any of its text", async (content) => {
    const folder = join(temp.path, "plugin-data", "checksum");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "settings.json"), content);
    const read = await new JsonPluginSettingsRepository(temp.path).get("checksum");
    expect(read.ok ? undefined : read.error.code).toBe("IO_ERROR");
    const error = JSON.stringify(read.ok ? undefined : read.error);
    expect(error).not.toMatch(/sk-secr|secret/);
    expect(error).toContain("settings.json");
  });
});
