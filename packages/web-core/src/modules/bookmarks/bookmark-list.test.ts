import { describe, expect, it } from "vitest";
import {
  canMoveBookmark,
  isBookmarked,
  movedBookmark,
  withBookmark,
  withoutBookmark,
} from "./bookmark-list.ts";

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

  it("swaps it with its neighbour, keeping its label, and leaves the list at the ends", () => {
    expect(movedBookmark(list, music, -1)).toEqual([
      { path: music, label: "Tunes" },
      { path: movies },
      { path: docs },
    ]);
    expect(movedBookmark(list, music, 1)).toEqual([
      { path: movies },
      { path: docs },
      { path: music, label: "Tunes" },
    ]);
    expect(movedBookmark(list, movies, -1)).toBe(list);
    expect(movedBookmark(list, docs, 1)).toBe(list);
    expect(movedBookmark(list, { rootId: "media", segments: ["Gone"] }, 1)).toBe(list);
  });

  it("tells whether it can move", () => {
    expect([canMoveBookmark(list, movies, -1), canMoveBookmark(list, movies, 1)]).toEqual([false, true]);
    expect([canMoveBookmark(list, docs, -1), canMoveBookmark(list, docs, 1)]).toEqual([true, false]);
  });
});
