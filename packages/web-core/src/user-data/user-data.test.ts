import { describe, expect, it } from "vitest";
import { workspaceReducer } from "../workspace/workspace.ts";
import { createWorkspace, DEFAULT_TAB_DEFAULTS } from "../workspace/workspace-state.ts";
import { canMoveBookmark, isBookmarked, movedBookmark, withBookmark, withoutBookmark } from "./bookmarks.ts";
import { openTabSet, tabSetOf } from "./tab-sets.ts";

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

describe("tab sets", () => {
  it("stores the folders of both panels' tabs, without roots overviews", () => {
    const workspace = [
      { type: "navigate", location: movies } as const,
      { type: "openTab", panel: 0, id: "l2", location: null, defaults: DEFAULT_TAB_DEFAULTS } as const,
      { type: "openTab", panel: 1, id: "r2", location: music, defaults: DEFAULT_TAB_DEFAULTS } as const,
    ].reduce(workspaceReducer, createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }));
    expect(tabSetOf(workspace)).toEqual({ panels: [[movies], [music]] });
  });

  it("opens a set as new tabs with fresh ids", () => {
    let next = 0;
    const action = openTabSet({ panels: [[movies, music], []] }, () => `t${++next}`, DEFAULT_TAB_DEFAULTS);
    expect(action).toEqual({
      type: "replaceTabs",
      panels: [
        [
          { id: "t1", location: movies },
          { id: "t2", location: music },
        ],
        [],
      ],
      emptyIds: ["t3", "t4"],
      defaults: DEFAULT_TAB_DEFAULTS,
    });
  });
});
