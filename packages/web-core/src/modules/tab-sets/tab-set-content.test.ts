import { MAX_TABS_PER_PANEL, TabSetSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { openViewer } from "../../tab-kinds/viewer/index.ts";
import { fakeBrowseContext } from "../../testing/index.ts";
import { workspaceReducer } from "../../workspace/workspace.ts";
import { createWorkspace, DEFAULT_TAB_DEFAULTS } from "../../workspace/workspace-state.ts";
import { addTabSet, openTabSet, tabSetOf } from "./tab-set-content.ts";
import { TAB_SET_ROW_ACTION, tabSetRows } from "./tab-set-rows.ts";

const movies = { rootId: "media", segments: ["Movies"] };
const music = { rootId: "media", segments: ["Music"] };

describe("tab sets", () => {
  it("stores the folders of both panels' tabs, without roots overviews", () => {
    const workspace = [
      { type: "navigate", location: movies } as const,
      { type: "openTab", panel: 0, id: "l2", location: null, defaults: DEFAULT_TAB_DEFAULTS } as const,
      { type: "openTab", panel: 1, id: "r2", location: music, defaults: DEFAULT_TAB_DEFAULTS } as const,
    ].reduce(workspaceReducer, createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }));
    expect(tabSetOf(workspace)).toEqual({ panels: [[movies], [music]] });
  });

  it("leaves viewers out of a set, which belong to a file and not to a place of work", () => {
    let state = workspaceReducer(createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }), {
      type: "navigate",
      location: movies,
    });
    const file = { rootId: "media", segments: ["Movies", "poster.png"] };
    openViewer(
      {
        ...fakeBrowseContext({ workspace: state }),
        layout: "dual",
        dispatch: (action) => {
          state = workspaceReducer(state, action);
        },
      },
      { viewerId: "image.image", path: file, opener: "l1" },
    );
    expect(state.panels[1].tabs).toHaveLength(2);
    expect(tabSetOf(state)).toEqual({ panels: [[movies], []] });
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

  it("fits a full panel into a stored set", () => {
    let state = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
    for (let index = 1; index < MAX_TABS_PER_PANEL; index += 1) {
      state = workspaceReducer(state, {
        type: "openTab",
        panel: 0,
        id: `t${index}`,
        location: { rootId: "media", segments: [`${index}`] },
        defaults: DEFAULT_TAB_DEFAULTS,
      });
    }
    expect(TabSetSchema.safeParse({ name: "All", ...tabSetOf(state) }).success).toBe(true);
  });

  it("adds only the folders a panel does not show yet, up to a full panel", () => {
    const workspace = workspaceReducer(createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }), {
      type: "navigate",
      location: movies,
    });
    let next = 0;
    const actions = addTabSet(
      workspace,
      { panels: [[movies, music, music], [movies]] },
      () => `t${++next}`,
      DEFAULT_TAB_DEFAULTS,
    );
    expect(actions).toEqual([
      {
        type: "openTab",
        panel: 0,
        id: "t1",
        location: music,
        defaults: DEFAULT_TAB_DEFAULTS,
        background: true,
      },
      {
        type: "openTab",
        panel: 1,
        id: "t2",
        location: movies,
        defaults: DEFAULT_TAB_DEFAULTS,
        background: true,
      },
    ]);
    let full = workspace;
    for (let index = 1; index < MAX_TABS_PER_PANEL; index += 1) {
      full = workspaceReducer(full, {
        type: "openTab",
        panel: 0,
        id: `f${index}`,
        location: { rootId: "media", segments: [`${index}`] },
        defaults: DEFAULT_TAB_DEFAULTS,
      });
    }
    expect(addTabSet(full, { panels: [[music], []] }, () => "x", DEFAULT_TAB_DEFAULTS)).toEqual([]);
  });

  it("lists each set as a row that opens it, with the button that adds it", () => {
    const rows = tabSetRows([{ id: "s1", value: { name: "Work", panels: [[movies], []] } }]);
    expect(rows).toEqual([{ id: "s1", name: "Work", commandId: "tabSet.open", action: TAB_SET_ROW_ACTION }]);
    expect(TAB_SET_ROW_ACTION).toEqual({ commandId: "tabSet.add", labelKey: "tabSets.add" });
  });
});
