import { MAX_TABS_PER_PANEL } from "@fdash-app/contracts";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { folderIn } from "../testing/index.ts";
import { insertionMarker, tabDropOutcome, tabSlotAt } from "./tab-move.ts";
import { workspaceReducer } from "./workspace.ts";
import {
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type PanelIndex,
  type WorkspaceAction,
  type WorkspaceState,
} from "./workspace-state.ts";

const defaults = DEFAULT_TAB_DEFAULTS;
const movies = { rootId: "media", segments: ["Movies"] };
const music = { rootId: "media", segments: ["Music"] };
const replacement = { id: "e1", location: null, defaults };

function apply(state: WorkspaceState, ...actions: WorkspaceAction[]): WorkspaceState {
  return actions.reduce(workspaceReducer, state);
}

const ids = (state: WorkspaceState, panel: PanelIndex) => state.panels[panel].tabs.map((tab) => tab.id);

/** Left: l1 l2 l3 (l1 active), right: r1 r2 (r2 active); the left panel is active. */
const initial = apply(
  createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }),
  { type: "openTab", panel: 0, id: "l2", location: movies, defaults },
  { type: "openTab", panel: 0, id: "l3", location: music, defaults },
  { type: "openTab", panel: 1, id: "r2", location: movies, defaults },
  { type: "activateTab", tabId: "l1" },
);

describe("moveTab", () => {
  it("reorders a tab in its panel; the slot counts the tabs as they are", () => {
    expect(ids(apply(initial, { type: "moveTab", tabId: "l1", slot: { panel: 0, index: 3 } }), 0)).toEqual([
      "l2",
      "l3",
      "l1",
    ]);
    expect(ids(apply(initial, { type: "moveTab", tabId: "l3", slot: { panel: 0, index: 0 } }), 0)).toEqual([
      "l3",
      "l1",
      "l2",
    ]);
    expect(ids(apply(initial, { type: "moveTab", tabId: "l1", slot: { panel: 0, index: 2 } }), 0)).toEqual([
      "l2",
      "l1",
      "l3",
    ]);
  });

  it("returns the same state when the active tab stays where it is", () => {
    expect(apply(initial, { type: "moveTab", tabId: "l1", slot: { panel: 0, index: 1 } })).toBe(initial);
    expect(apply(initial, { type: "moveTab", tabId: "l1", slot: { panel: 0, index: 0 } })).toBe(initial);
  });

  it("makes the moved tab active and its panel the active one", () => {
    const state = apply(initial, { type: "moveTab", tabId: "l2", slot: { panel: 0, index: 0 } });
    expect(activeTab(state).id).toBe("l2");
    const moved = apply(initial, { type: "moveTab", tabId: "l1", slot: { panel: 1, index: 1 } });
    expect(ids(moved, 1)).toEqual(["r1", "l1", "r2"]);
    expect(moved.activePanel).toBe(1);
    expect(activeTab(moved).id).toBe("l1");
    // The tab to the right takes over in the panel it left.
    expect(moved.panels[0].activeTabId).toBe("l2");
  });

  it("keeps the tab's whole state, a locked tab too", () => {
    const busy = apply(
      initial,
      { type: "activateTab", tabId: "l2" },
      { type: "navigate", location: music },
      { type: "select", names: ["a", "b"], mode: "replace" },
      { type: "setCursor", name: "b" },
      { type: "setSort", sort: { key: "size", dir: "desc" } },
      { type: "setViewMode", viewMode: "compact" },
      { type: "setLocked", tabId: "l2", locked: true },
    );
    const before = busy.panels[0].tabs.find((tab) => tab.id === "l2");
    const moved = apply(busy, { type: "moveTab", tabId: "l2", slot: { panel: 1, index: 0 } });
    expect(moved.panels[1].tabs[0]).toBe(before);
  });

  it("refuses a full target panel", () => {
    let full = initial;
    for (let count = 2; count < MAX_TABS_PER_PANEL; count += 1) {
      full = apply(full, { type: "openTab", panel: 1, id: `x${count}`, location: null, defaults });
    }
    expect(full.panels[1].tabs).toHaveLength(MAX_TABS_PER_PANEL);
    expect(apply(full, { type: "moveTab", tabId: "l1", slot: { panel: 1, index: 0 } })).toBe(full);
    // Reordering inside the full panel still works.
    expect(ids(apply(full, { type: "moveTab", tabId: "r1", slot: { panel: 1, index: 2 } }), 1)[1]).toBe("r1");
  });

  it("leaves the replacement tab in a panel whose last tab moves out, or refuses without one", () => {
    const one = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
    expect(apply(one, { type: "moveTab", tabId: "l1", slot: { panel: 1, index: 1 } })).toBe(one);
    const moved = apply(one, { type: "moveTab", tabId: "l1", slot: { panel: 1, index: 1 }, replacement });
    expect(ids(moved, 0)).toEqual(["e1"]);
    expect(moved.panels[0].activeTabId).toBe("e1");
    expect(folderIn(moved.panels[0].tabs[0]).location).toBeNull();
    expect(ids(moved, 1)).toEqual(["r1", "l1"]);
    // On the home folder when the replacement says so.
    const home = { ...replacement, location: movies };
    const toHome = apply(one, {
      type: "moveTab",
      tabId: "l1",
      slot: { panel: 1, index: 1 },
      replacement: home,
    });
    expect(folderIn(toHome.panels[0].tabs[0]).location).toEqual(movies);
    // An id in use is refused.
    const taken = { ...replacement, id: "r1" };
    expect(
      apply(one, { type: "moveTab", tabId: "l1", slot: { panel: 1, index: 0 }, replacement: taken }),
    ).toBe(one);
  });

  it("moves a locked last tab out too, leaving the replacement", () => {
    const one = apply(createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }), {
      type: "setLocked",
      tabId: "l1",
      locked: true,
    });
    const moved = apply(one, { type: "moveTab", tabId: "l1", slot: { panel: 1, index: 0 }, replacement });
    expect(ids(moved, 0)).toEqual(["e1"]);
    expect(moved.panels[1].tabs[0]?.locked).toBe(true);
  });

  it("clamps a slot past the end and ignores an unknown tab", () => {
    expect(ids(apply(initial, { type: "moveTab", tabId: "l1", slot: { panel: 1, index: 99 } }), 1)).toEqual([
      "r1",
      "r2",
      "l1",
    ]);
    expect(apply(initial, { type: "moveTab", tabId: "zz", slot: { panel: 1, index: 0 } })).toBe(initial);
  });

  it("never loses or duplicates a tab and keeps the others' order (property)", async () => {
    const slot = fc.record({
      panel: fc.constantFrom<PanelIndex>(0, 1),
      index: fc.integer({ min: -2, max: 6 }),
    });
    const tabId = fc.constantFrom("l1", "l2", "l3", "r1", "r2");
    await fc.assert(
      fc.property(fc.array(fc.tuple(tabId, slot), { maxLength: 12 }), (moves) => {
        let state = initial;
        let next = 0;
        for (const [id, at] of moves) {
          const before = state;
          state = workspaceReducer(state, {
            type: "moveTab",
            tabId: id,
            slot: at,
            replacement: { id: `e${++next}`, location: null, defaults },
          });
          const all = (s: WorkspaceState) => [...ids(s, 0), ...ids(s, 1)];
          const others = (s: WorkspaceState, panel: PanelIndex) => ids(s, panel).filter((x) => x !== id);
          // Every tab once; new ones only as a panel's replacement tab.
          expect(new Set(all(state)).size).toBe(all(state).length);
          for (const known of all(before)) expect(all(state)).toContain(known);
          expect(all(state).length - all(before).length).toBeLessThanOrEqual(1);
          // The other tabs keep their order in both panels.
          for (const panel of [0, 1] as const) {
            const kept = others(before, panel);
            expect(others(state, panel).filter((x) => kept.includes(x))).toEqual(
              kept.filter((x) => others(state, panel).includes(x)),
            );
          }
          for (const panel of state.panels) {
            expect(panel.tabs.length).toBeGreaterThan(0);
            expect(panel.tabs.some((tab) => tab.id === panel.activeTabId)).toBe(true);
          }
        }
      }),
    );
  });
});

describe("copyTab", () => {
  it("opens a copy at the slot like Copy tab to other panel; the active panel stays", () => {
    const busy = apply(
      initial,
      { type: "setCursor", name: "a" },
      { type: "setLocked", tabId: "l1", locked: true },
    );
    const state = apply(busy, { type: "copyTab", tabId: "l1", id: "c1", slot: { panel: 1, index: 1 } });
    expect(ids(state, 1)).toEqual(["r1", "c1", "r2"]);
    expect(state.panels[1].activeTabId).toBe("c1");
    expect(state.activePanel).toBe(0);
    expect(state.panels[1].tabs[1]).toMatchObject({
      locked: false,
      kindData: { location: null, cursor: "a" },
    });
    expect(apply(busy, { type: "copyTab", tabId: "l1", id: "r1", slot: { panel: 1, index: 0 } })).toBe(busy);
  });
});

describe("tab drops", () => {
  it("does nothing where the tab already is, refuses a full panel, else moves or copies", () => {
    expect(tabDropOutcome(initial, "l2", { panel: 0, index: 1 }, false)).toEqual({ kind: "none" });
    expect(tabDropOutcome(initial, "l2", { panel: 0, index: 2 }, false)).toEqual({ kind: "none" });
    expect(tabDropOutcome(initial, "l2", { panel: 0, index: 2 }, true)).toMatchObject({ kind: "copy" });
    expect(tabDropOutcome(initial, "l2", { panel: 1, index: 0 }, false)).toMatchObject({ kind: "move" });
    let full = initial;
    for (let count = 2; count < MAX_TABS_PER_PANEL; count += 1) {
      full = apply(full, { type: "openTab", panel: 1, id: `x${count}`, location: null, defaults });
    }
    expect(tabDropOutcome(full, "l2", { panel: 1, index: 0 }, false)).toEqual({ kind: "full", panel: 1 });
    expect(tabDropOutcome(full, "r1", { panel: 1, index: 3 }, true)).toEqual({ kind: "full", panel: 1 });
  });

  it("marks a slot before a tab, or after the panel's last tab", () => {
    expect(insertionMarker(initial, { panel: 0, index: 1 })).toEqual({ tabId: "l2", side: "before" });
    expect(insertionMarker(initial, { panel: 1, index: 2 })).toEqual({ tabId: "r2", side: "after" });
  });

  it("finds the slot between the tab centres; across the separator its centre decides", () => {
    const boxes = ["l1", "l2", "l3", "r1", "r2"].map((tabId, index) => ({ tabId, centre: 50 + index * 100 }));
    expect(tabSlotAt(initial, boxes, null, 10)).toEqual({ panel: 0, index: 0 });
    expect(tabSlotAt(initial, boxes, null, 120)).toEqual({ panel: 0, index: 1 });
    expect(tabSlotAt(initial, boxes, 300, 280)).toEqual({ panel: 0, index: 3 });
    expect(tabSlotAt(initial, boxes, 300, 320)).toEqual({ panel: 1, index: 0 });
    expect(tabSlotAt(initial, boxes, 300, 900)).toEqual({ panel: 1, index: 2 });
    expect(tabSlotAt(initial, [], null, 10)).toBeNull();
  });

  it("takes empty space after a panel's strip as its end, before its first tab as its start", () => {
    // The right panel's strip: r1 at 50, r2 at 150; its drop region reaches far past them.
    const right = ["r1", "r2"].map((tabId, index) => ({ tabId, centre: 50 + index * 100 }));
    const end = tabSlotAt(initial, right, null, 1200);
    expect(end).toEqual({ panel: 1, index: 2 });
    expect(tabSlotAt(initial, right, null, -400)).toEqual({ panel: 1, index: 0 });
    // A tab of the left panel dropped there moves to the right panel's end.
    expect(tabDropOutcome(initial, "l2", { panel: 1, index: 2 }, false)).toEqual({
      kind: "move",
      slot: { panel: 1, index: 2 },
    });
    expect(insertionMarker(initial, { panel: 1, index: 2 })).toEqual({ tabId: "r2", side: "after" });
  });
});
