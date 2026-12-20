import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OWNER_IDENTITY, type UserId, unwrap, VfsPath } from "@fdash/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { JsonBookmarkRepository } from "./json-bookmark-repository.ts";

const owner = OWNER_IDENTITY.id;
const p = (text: string) => unwrap(VfsPath.parseText(text));

describe("JsonBookmarkRepository", () => {
  let temp: TempDir;
  let repository: JsonBookmarkRepository;

  beforeEach(() => {
    temp = createTempDir("bookmarks");
    repository = new JsonBookmarkRepository(temp.path);
  });
  afterEach(() => temp.remove());

  it("starts empty, stores the list with the next revision and reads it back after a restart", async () => {
    expect(unwrap(await repository.get(owner))).toEqual({ value: [], revision: 0 });
    const saved = unwrap(
      await repository.replace(
        owner,
        [{ path: p("media:/Movies"), label: "Films" }, { path: p("backup:/") }],
        0,
      ),
    );
    expect(saved.revision).toBe(1);
    const reread = unwrap(await new JsonBookmarkRepository(temp.path).get(owner));
    expect(reread.revision).toBe(1);
    expect(reread.value.map((bookmark) => [bookmark.path.toString(), bookmark.label])).toEqual([
      ["media:/Movies", "Films"],
      ["backup:/", undefined],
    ]);
    const stored = JSON.parse(
      readFileSync(join(temp.path, "users", owner, "bookmarks.json"), "utf8"),
    ) as unknown;
    expect(stored).toEqual({
      schemaVersion: 1,
      revision: 1,
      bookmarks: [
        { path: { rootId: "media", segments: ["Movies"] }, label: "Films" },
        { path: { rootId: "backup", segments: [] } },
      ],
    });
  });

  it("refuses a stale revision and writes nothing; users are kept apart", async () => {
    unwrap(await repository.replace(owner, [{ path: p("media:/a") }], 0));
    const stale = await repository.replace(owner, [], 0);
    expect(!stale.ok && stale.error).toMatchObject({ code: "CONFLICT", details: { currentRevision: 1 } });
    expect(unwrap(await repository.get(owner)).value).toHaveLength(1);
    expect(unwrap(await repository.get("guest" as UserId)).revision).toBe(0);
  });

  it("refuses a file written by a newer fdash and names an invalid one at startup", async () => {
    mkdirSync(join(temp.path, "users", owner), { recursive: true });
    const file = join(temp.path, "users", owner, "bookmarks.json");
    writeFileSync(file, JSON.stringify({ schemaVersion: 2, revision: 1, bookmarks: [] }));
    expect((await repository.get(owner)).ok).toBe(false);
    writeFileSync(file, "{ not json");
    const verified = await repository.verifyAll();
    expect(!verified.ok && verified.error).toMatchObject({
      code: "IO_ERROR",
      details: { file: `users/${owner}/bookmarks.json` },
    });
    expect(readFileSync(file, "utf8")).toBe("{ not json");
  });
});
