import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TabSet } from "@fdash/application";
import { testPath as p } from "@fdash/application/testing";
import { MAX_TAB_SETS } from "@fdash/contracts";
import { OWNER_IDENTITY, type UserId, unwrap, type VfsPath } from "@fdash/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { JsonTabSetRepository } from "./json-tab-set-repository.ts";

const owner = OWNER_IDENTITY.id;

const work: Omit<TabSet, "revision"> = {
  id: "work",
  ownerId: owner,
  name: "Work",
  panels: [[p("/media/Movies"), p("/media/a.zip//acme-zip.zip:/dir")], [p("/backup")]],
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
    expect(
      unwrap(await repository.save(owner, { ...work, id: "home", name: "Home" }, undefined)).revision,
    ).toBe(2);
    expect(unwrap(await repository.save(owner, { ...work, name: "Job" }, 1)).revision).toBe(3);
    const reread = unwrap(await new JsonTabSetRepository(temp.path).list(owner));
    expect(reread.map((set) => [set.id, set.name, set.revision, set.ownerId])).toEqual([
      ["work", "Job", 3, owner],
      ["home", "Home", 2, owner],
    ]);
    expect(reread[0]?.panels[0][1]?.equals(work.panels[0][1] as VfsPath)).toBe(true);
    const stored = JSON.parse(
      readFileSync(join(temp.path, "users", owner, "tab-sets.json"), "utf8"),
    ) as unknown;
    expect(stored).toMatchObject({
      schemaVersion: 2,
      lastRevision: 3,
      tabSets: [{ id: "work", revision: 3 }, { id: "home" }],
    });
  });

  it("never repeats a revision when a set is deleted and created again, also after a restart", async () => {
    unwrap(await repository.save(owner, work, undefined));
    unwrap(await repository.save(owner, { ...work, name: "Job" }, 1));
    unwrap(await repository.delete(owner, "work", 2));
    const again = unwrap(await new JsonTabSetRepository(temp.path).save(owner, work, undefined));
    expect(again.revision).toBe(3);
    // A client that still holds revision 1 or 2 of the deleted set cannot overwrite the new one.
    for (const stale of [1, 2]) {
      const result = await repository.save(owner, { ...work, name: "stale" }, stale);
      expect(!result.ok && result.error).toMatchObject({ code: "CONFLICT", details: { currentRevision: 3 } });
    }
  });

  it("reads a version 1 file and continues after its highest revision", async () => {
    mkdirSync(join(temp.path, "users", owner), { recursive: true });
    const file = join(temp.path, "users", owner, "tab-sets.json");
    const panel = [{ rootId: "media", segments: ["Movies"] }];
    writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        tabSets: [
          { id: "a", name: "A", panels: [panel, []], updatedAt: 1, revision: 4 },
          { id: "b", name: "B", panels: [[], panel], updatedAt: 2, revision: 7 },
        ],
      }),
    );
    expect(unwrap(await repository.verifyAll())).toBeUndefined();
    const sets = unwrap(await repository.list(owner));
    expect(sets.map((set) => [set.id, set.revision, set.panels[0].map(String)])).toEqual([
      ["a", 4, ["/media/Movies"]],
      ["b", 7, []],
    ]);
    expect(unwrap(await repository.save(owner, { ...work, id: "c" }, undefined)).revision).toBe(8);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ schemaVersion: 2, lastRevision: 8 });
  });

  it(`refuses to create more than ${MAX_TAB_SETS} sets, but still changes existing ones`, async () => {
    // One save writes a set in the stored shape; the file is then filled to the limit in a single
    // write, so the test does not depend on 200 synced writes finishing within the timeout.
    unwrap(await repository.save(owner, { ...work, id: "set-0" }, undefined));
    const file = join(temp.path, "users", owner, "tab-sets.json");
    const stored = JSON.parse(readFileSync(file, "utf8")) as { tabSets: Record<string, unknown>[] };
    const [template] = stored.tabSets;
    const tabSets = Array.from({ length: MAX_TAB_SETS }, (_, index) => ({
      ...template,
      id: `set-${index}`,
      revision: index + 1,
    }));
    writeFileSync(file, JSON.stringify({ ...stored, tabSets, lastRevision: MAX_TAB_SETS }));
    const reopened = new JsonTabSetRepository(temp.path);
    expect(unwrap(await reopened.list(owner))).toHaveLength(MAX_TAB_SETS);
    repository = reopened;
    const tooMany = await repository.save(owner, { ...work, id: "one-more" }, undefined);
    expect(!tooMany.ok && tooMany.error).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { limit: MAX_TAB_SETS },
    });
    const first = unwrap(await repository.list(owner))[0];
    expect(
      (await repository.save(owner, { ...work, id: "set-0", name: "Renamed" }, first?.revision)).ok,
    ).toBe(true);
    expect(unwrap(await repository.list(owner))).toHaveLength(MAX_TAB_SETS);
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
