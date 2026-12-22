import type { VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { bookmarkId } from "./bookmark-list.ts";
import { hotlistItems, hotlistTarget, isBookmarkedLocation } from "./hotlist.ts";

const movies: VfsPathDto = { rootId: "media", segments: ["Movies"] };
const music: VfsPathDto = { rootId: "media", segments: ["Music"] };
const bookmarks = [{ path: movies }, { path: music }];

describe("the bookmark hotlist", () => {
  it("lists the bookmarks in order, a separator, adding the folder and managing the bookmarks", () => {
    const items = hotlistItems(bookmarks, { rootId: "media", segments: ["Docs"] });
    expect(items.map((item) => item.commandId)).toEqual([
      "bookmark.open",
      "bookmark.open",
      "bookmark.add",
      "places.show",
    ]);
    expect(items.map((item) => item.bookmark?.path)).toEqual([movies, music, undefined, undefined]);
    expect(items.map(hotlistTarget)).toEqual([
      { targetItem: bookmarkId(movies) },
      { targetItem: bookmarkId(music) },
      {},
      {},
    ]);
    expect(items.map((item) => item.separatorBefore ?? false)).toEqual([false, false, true, false]);
    expect(items.map((item) => item.labelKey)).toEqual([
      undefined,
      undefined,
      "hotlist.add",
      "hotlist.manage",
    ]);
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
  });

  it("offers to remove the folder instead when it is bookmarked, and marks its bookmark", () => {
    const items = hotlistItems(bookmarks, music);
    expect(items.map((item) => item.id)).toEqual([
      "bookmark:0",
      "bookmark:1",
      "bookmark.remove",
      "places.show",
    ]);
    expect(items.map((item) => item.current ?? false)).toEqual([false, true, false, false]);
    expect(items.find((item) => item.commandId === "bookmark.remove")?.labelKey).toBe("hotlist.remove");
  });

  it("keeps a bookmark's own name for the app to show", () => {
    const items = hotlistItems([{ path: movies, label: "Films" }, { path: music }], null);
    expect(items.map((item) => item.bookmark?.label)).toEqual(["Films", undefined, undefined, undefined]);
  });

  it("has no separator without bookmarks", () => {
    const items = hotlistItems([], movies);
    expect(items.map((item) => item.commandId)).toEqual(["bookmark.add", "places.show"]);
    expect(items.some((item) => item.separatorBefore === true)).toBe(false);
  });

  it("draws the bookmark button filled only for a bookmarked folder", () => {
    expect(isBookmarkedLocation(bookmarks, movies)).toBe(true);
    expect(isBookmarkedLocation(bookmarks, { rootId: "media", segments: ["Other"] })).toBe(false);
    expect(isBookmarkedLocation(bookmarks, null)).toBe(false);
  });
});
