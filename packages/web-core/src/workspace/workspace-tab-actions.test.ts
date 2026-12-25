import { describe, expect, it } from "vitest";
import { workspaceReducer } from "./workspace.ts";
import {
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  folderOf,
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
    expect(activeTab(state)).toMatchObject({ id: "l4", locked: false, kindData: { location: music } });
    // A taken id or an unknown tab changes nothing.
    expect(apply(three, { type: "duplicateTab", tabId: "l2", id: "r1" })).toBe(three);
    expect(apply(three, { type: "duplicateTab", tabId: "x", id: "l9" })).toBe(three);
  });

  it("replaces every unlocked tab; a panel without tabs shows the roots overview", () => {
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
    // The locked tab on Music stays first; the set's Music tab is not opened a second time.
    expect(state.panels[0].tabs.map((tab) => [tab.id, folderOf(tab), tab.locked])).toEqual([
      ["l3", music, true],
      ["a", movies, false],
    ]);
    expect(state.panels[0].activeTabId).toBe("a");
    expect(state.panels[1].tabs.map((tab) => [tab.id, folderOf(tab)])).toEqual([["e1", null]]);
  });

  it("activates a locked tab when the set adds nothing to its panel", () => {
    const state = apply(three, {
      type: "replaceTabs",
      panels: [[{ id: "a", location: music }], [{ id: "b", location: movies }]],
      emptyIds: ["e0", "e1"],
      defaults,
    });
    expect(state.panels[0].tabs.map((tab) => tab.id)).toEqual(["l3"]);
    expect(state.panels[0].activeTabId).toBe("l3");
    expect(state.panels[1].tabs.map((tab) => tab.id)).toEqual(["b"]);
  });

  it("restores the tabs held before, with their history and the focused panel", () => {
    const before = apply(three, { type: "focusPanel", panel: 1 });
    const replaced = apply(before, {
      type: "replaceTabs",
      panels: [[{ id: "a", location: movies }], []],
      emptyIds: ["e0", "e1"],
      defaults,
    });
    const restored = apply(replaced, {
      type: "restoreTabs",
      panels: before.panels,
      activePanel: before.activePanel,
    });
    expect(restored).toEqual(before);
    // Panels that break an invariant change nothing.
    const broken = { ...before.panels[0], activeTabId: "gone" };
    expect(apply(replaced, { type: "restoreTabs", panels: [broken, before.panels[1]], activePanel: 0 })).toBe(
      replaced,
    );
    expect(
      apply(replaced, { type: "restoreTabs", panels: [before.panels[0], before.panels[0]], activePanel: 0 }),
    ).toBe(replaced);
  });

  it("refuses to replace tabs with ids used twice", () => {
    const action: WorkspaceAction = {
      type: "replaceTabs",
      panels: [[{ id: "a", location: movies }], [{ id: "a", location: music }]],
      emptyIds: ["e0", "e1"],
      defaults,
    };
    expect(apply(three, action)).toBe(three);
    // Nor with the id of a locked tab that stays.
    expect(apply(three, { ...action, panels: [[{ id: "l3", location: movies }], []] })).toBe(three);
  });
});
