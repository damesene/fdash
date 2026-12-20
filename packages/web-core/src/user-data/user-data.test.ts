import { describe, expect, it } from "vitest";
import { workspaceReducer } from "../workspace/workspace.ts";
import { createWorkspace, DEFAULT_TAB_DEFAULTS } from "../workspace/workspace-state.ts";
import { isBookmarked, withBookmark, withoutBookmark } from "./bookmarks.ts";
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
