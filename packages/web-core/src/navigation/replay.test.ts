import { describe, expect, it } from "vitest";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type WorkspaceAction,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { folderChanges, replayActions } from "./replay.ts";

const work = { rootId: "work", segments: [] };
const src = { rootId: "work", segments: ["src"] };
const context = { loadId: "load-1", newTabId: () => "new", tabDefaults: DEFAULT_TAB_DEFAULTS };

function apply(state: WorkspaceState, ...actions: WorkspaceAction[]): WorkspaceState {
  return actions.reduce(workspaceReducer, state);
}

const initial = apply(createWorkspace({ panels: ["l", "r"], tabs: ["a", "b"] }), {
  type: "navigate",
  location: work,
});

describe("folderChanges", () => {
  it("reports the tab whose folder changed", () => {
    const after = apply(initial, { type: "navigate", location: src });
    expect(folderChanges(initial, after, "load-1")).toEqual([
      { loadId: "load-1", tabId: "a", from: work, to: src },
    ]);
  });

  it("reports nothing for switching, opening, closing or swapping tabs and panels", () => {
    const opened = apply(initial, {
      type: "openTab",
      panel: 0,
      id: "c",
      location: src,
      defaults: DEFAULT_TAB_DEFAULTS,
    });
    expect(folderChanges(initial, opened, "load-1")).toEqual([]);
    for (const action of [
      { type: "focusPanel", panel: 1 },
      { type: "activateTab", tabId: "a" },
      { type: "closeTab", tabId: "c" },
      { type: "swapPanels" },
      { type: "select", names: ["x"], mode: "replace" },
    ] satisfies WorkspaceAction[]) {
      expect(folderChanges(opened, apply(opened, action), "load-1")).toEqual([]);
    }
  });
});

describe("replayActions", () => {
  const moved = apply(initial, { type: "navigate", location: src }, { type: "focusPanel", panel: 1 });
  const change = { loadId: "load-1", tabId: "a", from: work, to: src };

  it("activates the tab and goes back in its own history", () => {
    expect(replayActions(moved, change, "undo", context)).toEqual([
      { type: "activateTab", tabId: "a" },
      { type: "back" },
    ]);
  });

  it("goes forward in the tab's history to redo", () => {
    const undone = apply(moved, ...replayActions(moved, change, "undo", context));
    expect(replayActions(undone, change, "redo", context)).toEqual([
      { type: "activateTab", tabId: "a" },
      { type: "forward" },
    ]);
  });

  it("navigates when the tab's history does not hold the folder, cursor on the folder left", () => {
    const lib = { rootId: "work", segments: ["lib"] };
    const elsewhere = {
      loadId: "load-1",
      tabId: "a",
      from: lib,
      to: { rootId: "work", segments: ["lib", "x"] },
    };
    expect(replayActions(moved, elsewhere, "undo", context)).toEqual([
      { type: "activateTab", tabId: "a" },
      { type: "navigate", location: lib, cursor: "x" },
    ]);
  });

  it("replays a change of a closed tab or an earlier page load in the active tab", () => {
    expect(replayActions(moved, { ...change, tabId: "gone" }, "undo", context)).toEqual([
      { type: "navigate", location: work, cursor: "src" },
    ]);
    expect(replayActions(moved, { ...change, loadId: "load-0" }, "undo", context)).toEqual([
      { type: "navigate", location: work, cursor: "src" },
    ]);
  });

  it("opens the folder in a new tab when the tab is locked", () => {
    const locked = apply(moved, { type: "setLocked", tabId: "a", locked: true });
    expect(replayActions(locked, change, "undo", context)).toEqual([
      { type: "activateTab", tabId: "a" },
      { type: "openTab", panel: 0, id: "new", location: work, defaults: DEFAULT_TAB_DEFAULTS, cursor: "src" },
    ]);
  });

  it("shows the tab that has the folder already rather than another new one", () => {
    const locked = apply(moved, { type: "setLocked", tabId: "a", locked: true });
    const asked = apply(locked, ...replayActions(locked, change, "undo", context));
    expect(asked.panels[0].tabs.map((tab) => tab.id)).toEqual(["a", "new"]);
    expect(replayActions(asked, change, "undo", context)).toEqual([
      { type: "activateTab", tabId: "a" },
      { type: "activateTab", tabId: "new" },
    ]);
  });
});
