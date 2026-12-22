import { describe, expect, it } from "vitest";
import { bookmarkMovedTo, isBookmarked, withBookmark, withoutBookmark } from "./bookmark-list.ts";

const movies = { rootId: "media", segments: ["Movies"] };
const music = { rootId: "media", segments: ["Music"] };

describe("bookmarks", () => {
  it("adds a folder once and removes it by location", () => {
    const one = withBookmark([], movies);
    expect(one).toEqual([{ path: movies }]);
    expect(withBookmark(one, { rootId: "media", segments: ["Movies"] })).toBe(one);
    expect(isBookmarked(one, movies)).toBe(true);
    expect(isBookmarked(one, music)).toBe(false);
    expect(withoutBookmark(withBookmark(one, music), movies)).toEqual([{ path: music }]);
  });
});

describe("moving a bookmark", () => {
  const docs = { rootId: "media", segments: ["Docs"] };
  const list = [{ path: movies }, { path: music, label: "Tunes" }, { path: docs }];

  it("puts it at the index given, keeping its label", () => {
    expect(bookmarkMovedTo(list, docs, 0)).toEqual([
      { path: docs },
      { path: movies },
      { path: music, label: "Tunes" },
    ]);
    expect(bookmarkMovedTo(list, movies, 2)).toEqual([
      { path: music, label: "Tunes" },
      { path: docs },
      { path: movies },
    ]);
    expect(bookmarkMovedTo(list, music, 0)).toEqual([
      { path: music, label: "Tunes" },
      { path: movies },
      { path: docs },
    ]);
  });

  it("clamps the index and leaves the list when nothing moves", () => {
    expect(bookmarkMovedTo(list, movies, 9)).toEqual([
      { path: music, label: "Tunes" },
      { path: docs },
      { path: movies },
    ]);
    expect(bookmarkMovedTo(list, docs, -3)[0]).toEqual({ path: docs });
    expect(bookmarkMovedTo(list, music, 1)).toBe(list);
    expect(bookmarkMovedTo(list, { rootId: "media", segments: ["Gone"] }, 0)).toBe(list);
  });
});
