import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { HISTORY_LIMIT } from "../tab-kinds/folder/index.ts";
import { folderIn } from "../testing/index.ts";
import { workspaceReducer } from "./workspace.ts";
import {
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type PanelIndex,
  sameLocation,
  type TabLocation,
  type WorkspaceAction,
  type WorkspaceState,
} from "./workspace-state.ts";

const root = { rootId: "media", segments: [] };
const movies = { rootId: "media", segments: ["Movies"] };
const alien = { rootId: "media", segments: ["Movies", "Alien"] };
const defaults = DEFAULT_TAB_DEFAULTS;

function apply(state: WorkspaceState, ...actions: WorkspaceAction[]): WorkspaceState {
  return actions.reduce(workspaceReducer, state);
}

const initial = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });

describe("tabs", () => {
  it("opens a tab in a panel, activates it and focuses that panel", () => {
    const state = apply(initial, { type: "openTab", panel: 1, id: "r2", location: movies, defaults });
    expect(state.activePanel).toBe(1);
    expect(state.panels[1].tabs.map((tab) => tab.id)).toEqual(["r1", "r2"]);
    expect(activeTab(state)).toMatchObject({ id: "r2", kindData: { location: movies, sort: defaults.sort } });
    expect(state.panels[0]).toBe(initial.panels[0]);
  });

  it("opens a background tab after the others without activating it or its panel", () => {
    const state = apply(initial, {
      type: "openTab",
      panel: 1,
      id: "r2",
      location: movies,
      defaults,
      background: true,
    });
    expect(state.activePanel).toBe(0);
    expect(state.panels[1].tabs.map((tab) => tab.id)).toEqual(["r1", "r2"]);
    expect(state.panels[1].activeTabId).toBe("r1");
  });

  it("refuses a duplicate tab id anywhere in the workspace", () => {
    expect(apply(initial, { type: "openTab", panel: 1, id: "l1", location: null, defaults })).toBe(initial);
  });

  it("closes a panel's last tab only with a replacement, and never a locked tab", () => {
    expect(apply(initial, { type: "closeTab", tabId: "l1" })).toBe(initial);
    const home = { rootId: "media", segments: ["Movies"] };
    const replaced = apply(initial, {
      type: "closeTab",
      tabId: "l1",
      replacement: { id: "n1", location: home, defaults },
    });
    expect(replaced.panels[0].tabs.map((tab) => tab.id)).toEqual(["n1"]);
    expect(replaced.panels[0].activeTabId).toBe("n1");
    expect(folderIn(activeTab(replaced, 0)).location).toEqual(home);
    // A replacement id in use is refused.
    expect(
      apply(initial, { type: "closeTab", tabId: "l1", replacement: { id: "r1", location: null, defaults } }),
    ).toBe(initial);
    const lockedLast = apply(initial, { type: "setLocked", tabId: "l1", locked: true });
    expect(
      apply(lockedLast, {
        type: "closeTab",
        tabId: "l1",
        replacement: { id: "n1", location: null, defaults },
      }),
    ).toBe(lockedLast);
    const locked = apply(
      initial,
      { type: "openTab", panel: 0, id: "l2", location: null, defaults },
      { type: "setLocked", tabId: "l2", locked: true },
    );
    expect(apply(locked, { type: "closeTab", tabId: "l2" })).toBe(locked);
  });

  it("activates the right neighbour when the active tab closes, the left one at the end", () => {
    const three = apply(
      initial,
      { type: "openTab", panel: 0, id: "l2", location: null, defaults },
      { type: "openTab", panel: 0, id: "l3", location: null, defaults },
    );
    expect(
      activeTab(apply(three, { type: "activateTab", tabId: "l2" }, { type: "closeTab", tabId: "l2" })).id,
    ).toBe("l3");
    expect(activeTab(apply(three, { type: "closeTab", tabId: "l3" })).id).toBe("l2");
    expect(activeTab(apply(three, { type: "closeTab", tabId: "l1" })).id).toBe("l3");
  });

  it("activating a tab of the other panel focuses that panel", () => {
    const state = apply(initial, { type: "activateTab", tabId: "r1" });
    expect(state.activePanel).toBe(1);
  });

  it("swaps panel contents and keeps focus on the same side", () => {
    const state = apply(initial, { type: "navigate", location: movies }, { type: "swapPanels" });
    expect(folderIn(activeTab(state, 1)).location).toEqual(movies);
    expect(folderIn(activeTab(state, 0)).location).toBeNull();
    expect(state.panels.map((panel) => panel.id)).toEqual(["left", "right"]);
    expect(state.activePanel).toBe(0);
  });
});

describe("navigation and history", () => {
  it("navigation resets selection, sets the cursor it is given and records history", () => {
    const state = apply(
      initial,
      { type: "navigate", location: movies },
      { type: "select", names: ["a.mkv"], mode: "add" },
      { type: "navigate", location: root, cursor: "Movies" },
    );
    expect(activeTab(state)).toMatchObject({ kindData: { location: root, cursor: "Movies", selection: [] } });
    expect(folderIn(activeTab(state)).history.back).toEqual([null, movies]);
  });

  it("goes back with the cursor on the folder left, and forward again", () => {
    const deep = apply(
      initial,
      { type: "navigate", location: movies },
      { type: "navigate", location: alien },
    );
    const back = apply(deep, { type: "back" });
    expect(activeTab(back)).toMatchObject({ kindData: { location: movies, cursor: "Alien" } });
    expect(folderIn(activeTab(back)).history.forward).toEqual([alien]);
    const forward = apply(back, { type: "forward" });
    expect(folderIn(activeTab(forward)).location).toEqual(alien);
    expect(folderIn(activeTab(forward)).history.forward).toEqual([]);
    expect(apply(initial, { type: "back" })).toBe(initial);
  });

  it("a new navigation clears forward history", () => {
    const state = apply(
      initial,
      { type: "navigate", location: movies },
      { type: "navigate", location: alien },
      { type: "back" },
      { type: "navigate", location: root },
    );
    expect(folderIn(activeTab(state)).history.forward).toEqual([]);
  });

  it("navigating to the shown folder changes nothing", () => {
    const state = apply(initial, { type: "navigate", location: movies });
    expect(apply(state, { type: "navigate", location: { rootId: "media", segments: ["Movies"] } })).toBe(
      state,
    );
  });

  it("a locked tab keeps its folder", () => {
    const locked = apply(
      initial,
      { type: "navigate", location: movies },
      { type: "setLocked", tabId: "l1", locked: true },
    );
    expect(apply(locked, { type: "navigate", location: root })).toBe(locked);
    expect(apply(locked, { type: "back" })).toBe(locked);
  });

  it("keeps at most HISTORY_LIMIT entries per direction", () => {
    const actions: WorkspaceAction[] = Array.from({ length: HISTORY_LIMIT + 20 }, (_, index) => ({
      type: "navigate",
      location: { rootId: "media", segments: [`f${index}`] },
    }));
    const state = apply(initial, ...actions);
    expect(folderIn(activeTab(state)).history.back).toHaveLength(HISTORY_LIMIT);
    expect(folderIn(activeTab(state)).history.back.at(-1)).toEqual({
      rootId: "media",
      segments: [`f${HISTORY_LIMIT + 18}`],
    });
  });
});

describe("a tab of another kind", () => {
  it("is left alone by every folder action", () => {
    const other: WorkspaceState = {
      ...initial,
      panels: [
        {
          ...initial.panels[0],
          tabs: [{ id: "l1", kindId: "other", kindData: { selection: [] }, locked: false }],
        },
        initial.panels[1],
      ],
    };
    const next = { ...DEFAULT_TAB_DEFAULTS, showHidden: true };
    const actions: WorkspaceAction[] = [
      { type: "navigate", location: movies },
      { type: "back" },
      { type: "forward" },
      { type: "setCursor", name: "a" },
      { type: "select", names: ["a"], mode: "replace", tabId: "l1" },
      { type: "retainSelection", existing: [] },
      { type: "setSort", sort: { key: "size", dir: "asc" } },
      { type: "setViewMode", viewMode: "compact" },
      { type: "setShowHidden", showHidden: true },
      { type: "leaveMounts", roots: [movies] },
    ];
    for (const action of actions) expect(workspaceReducer(other, action)).toBe(other);
    const applied = workspaceReducer(other, {
      type: "applyTabDefaults",
      previous: DEFAULT_TAB_DEFAULTS,
      next,
    });
    expect(applied.panels[0]).toBe(other.panels[0]);
  });
});

describe("selection", () => {
  it("toggles, adds, removes and replaces in selection order without duplicates", () => {
    const state = apply(
      initial,
      { type: "select", names: ["b", "a", "b"], mode: "toggle" },
      { type: "select", names: ["c", "a"], mode: "add" },
    );
    expect(folderIn(activeTab(state)).selection).toEqual(["a", "c"]);
    expect(
      folderIn(activeTab(apply(state, { type: "select", names: ["a"], mode: "remove" }))).selection,
    ).toEqual(["c"]);
    expect(
      folderIn(activeTab(apply(state, { type: "select", names: ["x", "x"], mode: "replace" }))).selection,
    ).toEqual(["x"]);
  });

  it("changes the selection of the tab named, not the active one, and ignores a tab gone", () => {
    const state = apply(
      initial,
      { type: "select", names: ["a"], mode: "add" },
      { type: "focusPanel", panel: 1 },
      { type: "select", names: ["b"], mode: "add" },
    );
    const cleared = apply(state, { type: "select", names: [], mode: "replace", tabId: "l1" });
    expect(folderIn(cleared.panels[0].tabs[0]).selection).toEqual([]);
    expect(folderIn(activeTab(cleared)).selection).toEqual(["b"]);
    expect(apply(state, { type: "select", names: [], mode: "replace", tabId: "gone" })).toBe(state);
  });

  it("moves the cursor of the tab named, not the active one, and ignores a tab gone", () => {
    const state = apply(initial, { type: "setCursor", name: "a" }, { type: "focusPanel", panel: 1 });
    const moved = apply(state, { type: "setCursor", name: "z", tabId: "l1" });
    expect(folderIn(moved.panels[0].tabs[0]).cursor).toBe("z");
    expect(folderIn(activeTab(moved)).cursor).toBe(folderIn(activeTab(state)).cursor);
    expect(apply(state, { type: "setCursor", name: "z", tabId: "gone" })).toBe(state);
  });

  it("drops names that no longer exist", () => {
    const state = apply(
      initial,
      { type: "select", names: ["a", "b", { bytes: "Yf8=" }], mode: "add" },
      { type: "retainSelection", existing: ["b", { bytes: "Yf8=" }] },
    );
    expect(folderIn(activeTab(state)).selection).toEqual(["b", { bytes: "Yf8=" }]);
  });

  it("selects byte names by exact bytes, apart from text names", () => {
    const state = apply(initial, {
      type: "select",
      names: [{ bytes: "Yf8=" }, "a", { bytes: "Yf8=" }],
      mode: "toggle",
    });
    expect(folderIn(activeTab(state)).selection).toEqual(["a"]);
  });

  it("gives tabs a changed view default unless the user changed that field in the tab", () => {
    const next = { sort: { key: "size", dir: "desc" }, viewMode: "compact", showHidden: true } as const;
    const applied = apply(initial, { type: "applyTabDefaults", previous: DEFAULT_TAB_DEFAULTS, next });
    for (const panel of applied.panels) {
      for (const tab of panel.tabs) expect(folderIn(tab)).toMatchObject(next);
    }
    expect(apply(applied, { type: "applyTabDefaults", previous: next, next })).toBe(applied);
    // The user sorted by date in the active tab before the defaults arrived: the sort stays.
    const sorted = apply(initial, { type: "setSort", sort: { key: "mtime", dir: "asc" } });
    const kept = apply(sorted, { type: "applyTabDefaults", previous: DEFAULT_TAB_DEFAULTS, next });
    expect(activeTab(kept)).toMatchObject({
      kindData: { sort: { key: "mtime", dir: "asc" }, showHidden: true },
    });
  });

  it("returns the same object for no-op actions", () => {
    expect(apply(initial, { type: "focusPanel", panel: 0 })).toBe(initial);
    expect(apply(initial, { type: "select", names: [], mode: "replace" })).toBe(initial);
    expect(apply(initial, { type: "activateTab", tabId: "nope" })).toBe(initial);
    expect(apply(initial, { type: "setSort", sort: { key: "name", dir: "asc" } })).toBe(initial);
    expect(apply(initial, { type: "setShowHidden", showHidden: false })).toBe(initial);
  });
});

describe("locations", () => {
  it("compares mount chains and byte names exactly", () => {
    const inZip = (name: string): TabLocation => ({
      rootId: "media",
      mount: { source: { rootId: "media", segments: ["a.zip"] }, providerId: "zip" },
      segments: [name],
    });
    expect(sameLocation(inZip("x"), inZip("x"))).toBe(true);
    expect(sameLocation(inZip("x"), { rootId: "media", segments: ["x"] })).toBe(false);
    expect(
      sameLocation({ rootId: "m", segments: [{ bytes: "YQ==" }] }, { rootId: "m", segments: ["a"] }),
    ).toBe(false);
  });
});

describe("invariants", () => {
  it("hold for any sequence of actions", async () => {
    const panel = fc.constantFrom<PanelIndex>(0, 1);
    const tabId = fc.constantFrom("l1", "r1", "t1", "t2", "t3");
    const name = fc.constantFrom("a", "b", "c");
    const location = fc.constantFrom<TabLocation>(null, root, movies, alien);
    const action: fc.Arbitrary<WorkspaceAction> = fc.oneof(
      panel.map((p) => ({ type: "focusPanel", panel: p }) as const),
      fc
        .tuple(panel, tabId, location)
        .map(([p, id, l]) => ({ type: "openTab", panel: p, id, location: l, defaults }) as const),
      tabId.map((id) => ({ type: "closeTab", tabId: id }) as const),
      tabId.map((id) => ({ type: "activateTab", tabId: id }) as const),
      fc
        .tuple(tabId, fc.boolean())
        .map(([id, locked]) => ({ type: "setLocked", tabId: id, locked }) as const),
      location.map((l) => ({ type: "navigate", location: l }) as const),
      fc.constant({ type: "back" } as const),
      fc.constant({ type: "forward" } as const),
      fc.constant({ type: "swapPanels" } as const),
      name.map((n) => ({ type: "setCursor", name: n }) as const),
      fc
        .tuple(
          fc.array(name),
          fc.constantFrom("replace", "add", "remove", "toggle") as fc.Arbitrary<"replace">,
        )
        .map(([names, mode]) => ({ type: "select", names, mode }) as const),
    );
    await fc.assert(
      fc.property(fc.array(action, { maxLength: 60 }), (actions) => {
        const state = apply(initial, ...actions);
        const ids = state.panels.flatMap((p) => p.tabs.map((tab) => tab.id));
        expect(new Set(ids).size).toBe(ids.length);
        for (const p of state.panels) {
          expect(p.tabs.length).toBeGreaterThanOrEqual(1);
          expect(p.tabs.some((tab) => tab.id === p.activeTabId)).toBe(true);
          for (const folder of p.tabs.map(folderIn)) {
            expect(new Set(folder.selection).size).toBe(folder.selection.length);
            expect(folder.history.back.length).toBeLessThanOrEqual(HISTORY_LIMIT);
          }
        }
      }),
    );
  });
});
