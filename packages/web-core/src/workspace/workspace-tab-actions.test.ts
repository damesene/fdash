import { describe, expect, it } from "vitest";
import { workspaceReducer } from "./workspace.ts";
import {
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type WorkspaceAction,
  type WorkspaceState,
} from "./workspace-state.ts";

const movies = { rootId: "media", segments: ["Movies"] };
const music = { rootId: "media", segments: ["Music"] };
const defaults = DEFAULT_TAB_DEFAULTS;

function apply(state: WorkspaceState, ...actions: WorkspaceAction[]): WorkspaceState {
  return actions.reduce(workspaceReducer, state);
}

const initial = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
const three = apply(
  initial,
  { type: "openTab", panel: 0, id: "l2", location: movies, defaults },
  { type: "openTab", panel: 0, id: "l3", location: music, defaults },
  { type: "setLocked", tabId: "l3", locked: true },
);

describe("tab menu actions (M4)", () => {
  it("closes the other unlocked tabs of the tab's panel and activates it", () => {
    const state = apply(three, { type: "focusPanel", panel: 1 }, { type: "closeOtherTabs", tabId: "l2" });
    expect(state.panels[0].tabs.map((tab) => tab.id)).toEqual(["l2", "l3"]);
    expect(state.panels[0].activeTabId).toBe("l2");
    expect(state.activePanel).toBe(0);
    expect(state.panels[1]).toBe(three.panels[1]);
  });

  it("duplicates a tab right after it, unlocked and active", () => {
    const state = apply(three, { type: "duplicateTab", tabId: "l3", id: "l4" });
    expect(state.panels[0].tabs.map((tab) => tab.id)).toEqual(["l1", "l2", "l3", "l4"]);
    expect(activeTab(state)).toMatchObject({ id: "l4", location: music, locked: false });
    // A taken id or an unknown tab changes nothing.
    expect(apply(three, { type: "duplicateTab", tabId: "l2", id: "r1" })).toBe(three);
    expect(apply(three, { type: "duplicateTab", tabId: "x", id: "l9" })).toBe(three);
  });

  it("replaces every tab; a panel without tabs shows the roots overview", () => {
    const state = apply(three, {
      type: "replaceTabs",
      panels: [
        [
          { id: "a", location: movies },
          { id: "b", location: music },
        ],
        [],
      ],
      emptyIds: ["e0", "e1"],
      defaults,
    });
    expect(state.activePanel).toBe(0);
    expect(state.panels[0].tabs.map((tab) => [tab.id, tab.location])).toEqual([
      ["a", movies],
      ["b", music],
    ]);
    expect(state.panels[0].activeTabId).toBe("a");
    expect(state.panels[1].tabs.map((tab) => [tab.id, tab.location])).toEqual([["e1", null]]);
  });

  it("refuses to replace tabs with ids used twice", () => {
    const action: WorkspaceAction = {
      type: "replaceTabs",
      panels: [[{ id: "a", location: movies }], [{ id: "a", location: music }]],
      emptyIds: ["e0", "e1"],
      defaults,
    };
    expect(apply(three, action)).toBe(three);
  });
});
