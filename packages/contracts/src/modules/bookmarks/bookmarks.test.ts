import { describe, expect, it } from "vitest";
import { checkUserDataValue } from "../../user-data/user-data-registry.ts";
import { BOOKMARKS_DATA, MAX_BOOKMARKS } from "./index.ts";

const media = { rootId: "media", segments: ["Movies"] };

describe("the bookmarks declaration", () => {
  it("keeps an ordered list of folders with optional labels, empty at first", () => {
    expect(BOOKMARKS_DATA.empty).toEqual([]);
    const list = [{ path: media, label: "Films" }, { path: { rootId: "backup", segments: [] } }];
    expect(checkUserDataValue(BOOKMARKS_DATA, list, 1024 * 1024)).toEqual({ ok: true, value: list });
  });

  it("refuses an empty label, unknown fields and more than the limit", () => {
    for (const value of [
      [{ path: media, label: "" }],
      [{ path: media, pinned: true }],
      Array.from({ length: MAX_BOOKMARKS + 1 }, () => ({ path: media })),
    ]) {
      expect(checkUserDataValue(BOOKMARKS_DATA, value, 1024 * 1024).ok).toBe(false);
    }
  });
});
