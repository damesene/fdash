import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TabSet } from "@fdash/application";
import { OWNER_IDENTITY, type UserId, unwrap, VfsPath } from "@fdash/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { JsonTabSetRepository } from "./json-tab-set-repository.ts";

const owner = OWNER_IDENTITY.id;
const p = (text: string) => unwrap(VfsPath.parseText(text));

const work: Omit<TabSet, "revision"> = {
  id: "work",
  ownerId: owner,
  name: "Work",
  panels: [[p("media:/Movies"), p("media:/a.zip//acme-zip.zip:/dir")], [p("backup:/")]],
  updatedAt: 42,
};

describe("JsonTabSetRepository", () => {
  let temp: TempDir;
  let repository: JsonTabSetRepository;

  beforeEach(() => {
    temp = createTempDir("tab-sets");
    repository = new JsonTabSetRepository(temp.path);
  });
  afterEach(() => temp.remove());

  it("stores tab sets with revisions in a versioned file and reads them back after a restart", async () => {
    expect(unwrap(await repository.list(owner))).toEqual([]);
    expect(unwrap(await repository.save(owner, work, undefined)).revision).toBe(1);
    unwrap(await repository.save(owner, { ...work, id: "home", name: "Home" }, undefined));
    expect(unwrap(await repository.save(owner, { ...work, name: "Job" }, 1)).revision).toBe(2);
    const reread = unwrap(await new JsonTabSetRepository(temp.path).list(owner));
    expect(reread.map((set) => [set.id, set.name, set.revision, set.ownerId])).toEqual([
      ["work", "Job", 2, owner],
      ["home", "Home", 1, owner],
    ]);
    expect(reread[0]?.panels[0][1]?.equals(work.panels[0][1] as VfsPath)).toBe(true);
    const stored = JSON.parse(
      readFileSync(join(temp.path, "users", owner, "tab-sets.json"), "utf8"),
    ) as unknown;
    expect(stored).toMatchObject({
      schemaVersion: 1,
      tabSets: [{ id: "work", revision: 2 }, { id: "home" }],
    });
  });

  it("refuses stale revisions, creating an existing set and changing a missing one", async () => {
    unwrap(await repository.save(owner, work, undefined));
    const create = await repository.save(owner, work, undefined);
    expect(!create.ok && create.error).toMatchObject({ code: "CONFLICT", details: { currentRevision: 1 } });
    const stale = await repository.save(owner, work, 3);
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");
    const missing = await repository.save(owner, { ...work, id: "other" }, 1);
    expect(!missing.ok && missing.error.code).toBe("NOT_FOUND");
    const staleDelete = await repository.delete(owner, "work", 2);
    expect(!staleDelete.ok && staleDelete.error.code).toBe("CONFLICT");
    unwrap(await repository.delete(owner, "work", 1));
    const gone = await repository.delete(owner, "work", 1);
    expect(!gone.ok && gone.error.code).toBe("NOT_FOUND");
    expect(unwrap(await repository.list(owner))).toEqual([]);
  });

  it("keeps users apart and refuses a set of another owner", async () => {
    unwrap(await repository.save(owner, work, undefined));
    const guest = "guest" as UserId;
    expect(unwrap(await repository.list(guest))).toEqual([]);
    const mismatch = await repository.save(guest, work, undefined);
    expect(!mismatch.ok && mismatch.error.code).toBe("VALIDATION_ERROR");
  });

  it("serialises concurrent saves: exactly one of two based on the same revision wins", async () => {
    unwrap(await repository.save(owner, work, undefined));
    const results = await Promise.all([
      repository.save(owner, { ...work, name: "A" }, 1),
      repository.save(owner, { ...work, name: "B" }, 1),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(unwrap(await repository.list(owner))[0]?.revision).toBe(2);
  });

  it("reports an invalid file by name at startup and never replaces it", async () => {
    mkdirSync(join(temp.path, "users", owner), { recursive: true });
    const file = join(temp.path, "users", owner, "tab-sets.json");
    writeFileSync(file, JSON.stringify({ schemaVersion: 1, tabSets: [{ id: "x" }] }));
    const verified = await repository.verifyAll();
    expect(!verified.ok && verified.error).toMatchObject({
      code: "IO_ERROR",
      details: { file: `users/${owner}/tab-sets.json` },
    });
    expect((await repository.save(owner, work, undefined)).ok).toBe(false);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ schemaVersion: 1, tabSets: [{ id: "x" }] });
  });
});
