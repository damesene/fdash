import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_USER_SETTINGS } from "@fdash-app/application";
import { OWNER_IDENTITY, unwrap, VfsPath } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { JsonUserSettingsRepository } from "./json-user-settings-repository.ts";

const owner = OWNER_IDENTITY.id;

describe("JsonUserSettingsRepository", () => {
  let temp: TempDir;
  let dir: string;
  let repository: JsonUserSettingsRepository;

  beforeEach(() => {
    temp = createTempDir("settings");
    dir = temp.path;
    repository = new JsonUserSettingsRepository(dir);
  });
  afterEach(() => temp.remove());

  it("returns defaults at revision 0 before anything is stored", async () => {
    expect(unwrap(await repository.get(owner))).toEqual({ value: DEFAULT_USER_SETTINGS, revision: 0 });
  });

  it("stores a change atomically with the next revision and reads it back after a restart", async () => {
    const home = unwrap(VfsPath.parseText("/media/Movies"));
    const saved = unwrap(await repository.update(owner, { showHidden: true, homeFolder: home }, 0));
    expect(saved.revision).toBe(1);
    const reread = unwrap(await new JsonUserSettingsRepository(dir).get(owner));
    expect(reread.revision).toBe(1);
    expect(reread.value.showHidden).toBe(true);
    expect(reread.value.homeFolder?.equals(home)).toBe(true);
    const stored = JSON.parse(readFileSync(join(dir, "users", owner, "settings.json"), "utf8")) as Record<
      string,
      unknown
    >;
    expect(stored).toMatchObject({ schemaVersion: 3, revision: 1, settings: { showHidden: true } });
    expect(readdirSync(join(dir, "users", owner))).toEqual(["settings.json"]);
  });

  it("removes the home folder for a null home and keeps the other settings", async () => {
    const home = unwrap(VfsPath.parseText("/media/Movies"));
    unwrap(await repository.update(owner, { showHidden: true, homeFolder: home }, 0));
    const cleared = unwrap(await repository.update(owner, { homeFolder: null }, 1));
    expect(cleared.value.homeFolder).toBeUndefined();
    const reread = unwrap(await new JsonUserSettingsRepository(dir).get(owner));
    expect(reread.value).not.toHaveProperty("homeFolder");
    expect(reread.value.showHidden).toBe(true);
  });

  it("stores the action bar order and reads it back after a restart", async () => {
    const actionBar = { browsing: ["view.refresh", "folder.create"], selection: ["entry.delete"] };
    unwrap(await repository.update(owner, { actionBar }, 0));
    const reread = unwrap(await new JsonUserSettingsRepository(dir).get(owner));
    expect(reread.value.actionBar).toEqual(actionBar);
  });

  it("reads stored action bar lists beyond the request limits of the contract (M4-5)", async () => {
    mkdirSync(join(dir, "users", owner), { recursive: true });
    const browsing = Array.from({ length: 250 }, (_, index) => `plugin.p.${"x".repeat(210)}${index}`);
    writeFileSync(
      join(dir, "users", owner, "settings.json"),
      JSON.stringify({
        schemaVersion: 2,
        revision: 3,
        settings: { ...DEFAULT_USER_SETTINGS, actionBar: { browsing, selection: [] } },
      }),
    );
    expect(unwrap(await repository.get(owner)).value.actionBar.browsing).toEqual(browsing);
  });

  it("reads a version 1 file with the default action bar order and keeps its settings", async () => {
    mkdirSync(join(dir, "users", owner), { recursive: true });
    const file = join(dir, "users", owner, "settings.json");
    const { actionBar: _added, ...version1 } = DEFAULT_USER_SETTINGS;
    writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        revision: 4,
        settings: { ...version1, theme: "dark", keymap: { "view.refresh": ["F9"] } },
      }),
    );
    const read = unwrap(await repository.get(owner));
    expect(read).toEqual({
      revision: 4,
      value: {
        ...DEFAULT_USER_SETTINGS,
        theme: "dark",
        keymap: { "view.refresh": ["F9"] },
        actionBar: { browsing: [], selection: [] },
      },
    });
    // The next change writes the current version.
    unwrap(await repository.update(owner, { showHidden: true }, 4));
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
      schemaVersion: 3,
      revision: 5,
      settings: { theme: "dark", actionBar: { browsing: [], selection: [] } },
    });
  });

  it("refuses a change based on an old revision and writes nothing", async () => {
    unwrap(await repository.update(owner, { theme: "dark" }, 0));
    const stale = await repository.update(owner, { theme: "light" }, 0);
    expect(!stale.ok && stale.error).toMatchObject({ code: "CONFLICT", details: { currentRevision: 1 } });
    expect(unwrap(await repository.get(owner)).value.theme).toBe("dark");
  });

  it("serialises concurrent updates: exactly one of two based on the same revision wins", async () => {
    const results = await Promise.all([
      repository.update(owner, { theme: "dark" }, 0),
      repository.update(owner, { theme: "light" }, 0),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(unwrap(await repository.get(owner)).revision).toBe(1);
  });

  it("reports an unreadable file instead of replacing it", async () => {
    mkdirSync(join(dir, "users", owner), { recursive: true });
    writeFileSync(join(dir, "users", owner, "settings.json"), "{ not json");
    const read = await repository.get(owner);
    expect(!read.ok && read.error).toMatchObject({
      code: "IO_ERROR",
      details: { file: `users/${owner}/settings.json` },
    });
    const update = await repository.update(owner, { theme: "dark" }, 0);
    expect(update.ok).toBe(false);
    expect(readFileSync(join(dir, "users", owner, "settings.json"), "utf8")).toBe("{ not json");
  });

  it("checks every stored file at startup and names the invalid one", async () => {
    expect((await repository.verifyAll()).ok).toBe(true);
    unwrap(await repository.update(owner, { theme: "dark" }, 0));
    expect((await repository.verifyAll()).ok).toBe(true);
    mkdirSync(join(dir, "users", "guest"), { recursive: true });
    writeFileSync(join(dir, "users", "guest", "settings.json"), "{ not json");
    const verified = await repository.verifyAll();
    expect(!verified.ok && verified.error).toMatchObject({
      code: "IO_ERROR",
      details: { file: "users/guest/settings.json" },
    });
  });

  it("reports an unusable users folder at startup as a value, not a crash", async () => {
    writeFileSync(join(dir, "users"), "not a folder");
    const verified = await repository.verifyAll();
    expect(!verified.ok && verified.error).toMatchObject({
      code: "IO_ERROR",
      details: { file: "users", reason: "ENOTDIR" },
    });
  });

  it("reports a failed write without the OS path", async () => {
    // The temporary file of the first write already exists, so creating it fails.
    mkdirSync(join(dir, "users", owner), { recursive: true });
    writeFileSync(join(dir, "users", owner, `.settings.json.${process.pid}-1.tmp`), "");
    const update = await new JsonUserSettingsRepository(dir).update(owner, { theme: "dark" }, 0);
    expect(!update.ok && update.error).toMatchObject({ code: "IO_ERROR", details: { reason: "EEXIST" } });
    expect(JSON.stringify(!update.ok && update.error)).not.toContain(dir);
  });

  it("reports a settings file that cannot be read at all, and keeps serving later calls", async () => {
    mkdirSync(join(dir, "users", owner, "settings.json"), { recursive: true });
    const update = await repository.update(owner, { theme: "dark" }, 0);
    expect(!update.ok && update.error).toMatchObject({ code: "IO_ERROR", details: { reason: "EISDIR" } });
    expect(JSON.stringify(!update.ok && update.error)).not.toContain(dir);
    expect((await repository.get(owner)).ok).toBe(false);
  });

  it("refuses a file written by a newer fdash", async () => {
    mkdirSync(join(dir, "users", owner), { recursive: true });
    writeFileSync(
      join(dir, "users", owner, "settings.json"),
      JSON.stringify({ schemaVersion: 9, revision: 1, settings: {} }),
    );
    const read = await repository.get(owner);
    expect(!read.ok && read.error.code).toBe("IO_ERROR");
  });
});
