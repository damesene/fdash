import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unwrap } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { JsonPluginStateRepository, PLUGIN_STATE_FORMAT } from "./json-plugin-state-repository.ts";

describe("JsonPluginStateRepository", () => {
  let temp: TempDir;
  let repository: JsonPluginStateRepository;
  const file = () => join(temp.path, "plugins", "state.json");

  beforeEach(() => {
    temp = createTempDir("plugin-state");
    repository = new JsonPluginStateRepository(temp.path);
  });
  afterEach(() => temp.remove());

  it("starts empty and stores records with schemaVersion and the next revision", async () => {
    expect(unwrap(await repository.load())).toEqual({ value: [], revision: 0 });
    const records = [
      { id: "checksum", enabled: false, disabledBy: "owner" as const, crashCount: 0 },
      {
        id: "zip",
        enabled: false,
        disabledBy: "crashes" as const,
        reason: "3 crashes",
        crashCount: 3,
        installedVersion: "1.2.0",
      },
    ];
    expect(unwrap(await repository.replace(records, 0)).revision).toBe(1);
    expect(JSON.parse(readFileSync(file(), "utf8"))).toEqual({
      schemaVersion: 1,
      revision: 1,
      plugins: records,
    });
    expect(unwrap(await new JsonPluginStateRepository(temp.path).load())).toEqual({
      value: records,
      revision: 1,
    });
  });

  it("refuses a stale revision with the current one", async () => {
    unwrap(await repository.replace([{ id: "a", enabled: true, crashCount: 0 }], 0));
    const stale = await repository.replace([], 0);
    expect(stale.ok ? undefined : stale.error).toMatchObject({
      code: "CONFLICT",
      details: { currentRevision: 1 },
    });
  });

  it("reports an invalid or newer file and never overwrites it", async () => {
    mkdirSync(join(temp.path, "plugins"));
    writeFileSync(file(), "{ not json");
    const broken = await repository.load();
    expect(broken.ok ? undefined : broken.error).toMatchObject({
      code: "IO_ERROR",
      details: { file: "plugins/state.json" },
    });
    expect((await repository.replace([], 0)).ok).toBe(false);
    expect(readFileSync(file(), "utf8")).toBe("{ not json");
    writeFileSync(file(), JSON.stringify({ schemaVersion: 2, revision: 1, plugins: [] }));
    const newer = await repository.load();
    expect(newer.ok ? "" : String(newer.error.details?.reason)).toContain(
      "newer than this fdash build reads",
    );
  });

  it("decodes the current format and refuses unknown fields' types", () => {
    expect(PLUGIN_STATE_FORMAT.decode({ schemaVersion: 1, revision: 2, plugins: [] }).ok).toBe(true);
    expect(PLUGIN_STATE_FORMAT.decode({ schemaVersion: 1, revision: 2, plugins: [{ id: "a" }] }).ok).toBe(
      false,
    );
  });

  it("writes concurrent changes one after another", async () => {
    const results = await Promise.all([
      repository.replace([], 0),
      repository.replace([], 1),
      repository.replace([], 2),
    ]);
    expect(results.map((result) => (result.ok ? result.value.revision : 0))).toEqual([1, 2, 3]);
  });
});
