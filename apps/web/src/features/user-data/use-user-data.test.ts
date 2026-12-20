import type { BookmarkDto } from "@fdash/contracts";
import type { ClientResult, CoreClient } from "@fdash/web-core";
import { describe, expect, it, vi } from "vitest";
import { changeBookmarks, type StoredBookmarks } from "./use-user-data.ts";

const movies = { rootId: "media", segments: ["Movies"] };
const music = { rootId: "media", segments: ["Music"] };
const add = (list: readonly BookmarkDto[]) => [...list, { path: movies }];

const conflict = {
  ok: false as const,
  error: { kind: "api" as const, code: "CONFLICT" as const, message: "changed" },
};

describe("changeBookmarks", () => {
  it("saves the change on the revision read", async () => {
    const saveBookmarks = vi.fn(async (body: { bookmarks: BookmarkDto[] }) => ({
      ok: true as const,
      value: { revision: 4, bookmarks: body.bookmarks },
    }));
    const client = { saveBookmarks } as unknown as CoreClient;
    const result = await changeBookmarks(client, { revision: 3, bookmarks: [] }, add);
    expect(saveBookmarks).toHaveBeenCalledWith({ bookmarks: [{ path: movies }] }, 3);
    expect(result).toEqual({ ok: true, value: { revision: 4, bookmarks: [{ path: movies }] } });
  });

  it("applies the change once more on the newer list after a conflict", async () => {
    const answers: ClientResult<StoredBookmarks>[] = [
      conflict,
      { ok: true, value: { revision: 6, bookmarks: [{ path: music }, { path: movies }] } },
    ];
    const saveBookmarks = vi.fn(async () => answers.shift() ?? conflict);
    const getBookmarks = vi.fn(async () => ({
      ok: true as const,
      value: { revision: 5, bookmarks: [{ path: music }] },
    }));
    const client = { saveBookmarks, getBookmarks } as unknown as CoreClient;
    const result = await changeBookmarks(client, { revision: 3, bookmarks: [] }, add);
    expect(saveBookmarks).toHaveBeenLastCalledWith({ bookmarks: [{ path: music }, { path: movies }] }, 5);
    expect(result.ok).toBe(true);
  });

  it("gives up after a second conflict, and reads the list first when none is known", async () => {
    const saveBookmarks = vi.fn(async () => conflict);
    const getBookmarks = vi.fn(async () => ({ ok: true as const, value: { revision: 1, bookmarks: [] } }));
    const client = { saveBookmarks, getBookmarks } as unknown as CoreClient;
    expect(await changeBookmarks(client, undefined, add)).toEqual(conflict);
    expect(getBookmarks).toHaveBeenCalledTimes(2);
    expect(saveBookmarks).toHaveBeenCalledTimes(2);
  });
});
