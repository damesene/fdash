import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  activeTab,
  createWorkspace,
  type PanelIndex,
  type WorkspaceAction,
  type WorkspaceState,
  workspaceReducer,
} from "./workspace.ts";

const media = { rootId: "media", segments: ["movies"] };

function apply(state: WorkspaceState, ...actions: WorkspaceAction[]): WorkspaceState {
  return actions.reduce(workspaceReducer, state);
}

describe("workspaceReducer", () => {
  const initial = createWorkspace("l1", "r1");

  it("opens a tab in a panel, activates it and focuses that panel", () => {
    const state = apply(initial, { type: "openTab", panel: 1, id: "r2", location: media });
    expect(state.activePanel).toBe(1);
    expect(state.panels[1].tabs.map((tab) => tab.id)).toEqual(["r1", "r2"]);
    expect(activeTab(state).location).toEqual(media);
    expect(state.panels[0]).toBe(initial.panels[0]);
  });

  it("never closes the last tab of a panel", () => {
    expect(apply(initial, { type: "closeTab", panel: 0, tab: 0 })).toBe(initial);
  });

  it("keeps the same tab active when an earlier tab closes", () => {
    const state = apply(
      initial,
      { type: "openTab", panel: 0, id: "l2", location: null },
      { type: "openTab", panel: 0, id: "l3", location: null },
      { type: "closeTab", panel: 0, tab: 0 },
    );
    expect(activeTab(state).id).toBe("l3");
  });

  it("navigation resets cursor and selection", () => {
    const state = apply(
      initial,
      { type: "navigate", location: media },
      { type: "setCursor", name: "a.mkv" },
      { type: "toggleSelection", name: "a.mkv" },
      { type: "navigate", location: { rootId: "media", segments: [] } },
    );
    expect(activeTab(state)).toMatchObject({ cursor: null, selection: [] });
  });

  it("toggles selection in selection order without duplicates", () => {
    const state = apply(
      initial,
      { type: "toggleSelection", name: "b" },
      { type: "toggleSelection", name: "a" },
      { type: "toggleSelection", name: "b" },
      { type: "toggleSelection", name: "c" },
    );
    expect(activeTab(state).selection).toEqual(["a", "c"]);
  });

  it("returns the same object for no-op actions", () => {
    expect(apply(initial, { type: "focusPanel", panel: 0 })).toBe(initial);
    expect(apply(initial, { type: "clearSelection" })).toBe(initial);
    expect(apply(initial, { type: "activateTab", panel: 0, tab: 5 }).panels[0]).toBe(initial.panels[0]);
  });

  it("keeps its invariants for any sequence of actions", async () => {
    const panel = fc.constantFrom<PanelIndex>(0, 1);
    const index = fc.integer({ min: -1, max: 6 });
    const name = fc.constantFrom("a", "b", "c");
    const action: fc.Arbitrary<WorkspaceAction> = fc.oneof(
      panel.map((p) => ({ type: "focusPanel", panel: p }) as const),
      fc
        .tuple(panel, fc.uuid())
        .map(([p, id]) => ({ type: "openTab", panel: p, id, location: null }) as const),
      fc.tuple(panel, index).map(([p, tab]) => ({ type: "closeTab", panel: p, tab }) as const),
      fc.tuple(panel, index).map(([p, tab]) => ({ type: "activateTab", panel: p, tab }) as const),
      fc.constant({ type: "navigate", location: media } as const),
      name.map((n) => ({ type: "setCursor", name: n }) as const),
      name.map((n) => ({ type: "toggleSelection", name: n }) as const),
      fc.constant({ type: "clearSelection" } as const),
    );
    await fc.assert(
      fc.asyncProperty(fc.array(action, { maxLength: 40 }), async (actions) => {
        const state = apply(initial, ...actions);
        for (const p of state.panels) {
          expect(p.tabs.length).toBeGreaterThanOrEqual(1);
          expect(p.activeTab).toBeGreaterThanOrEqual(0);
          expect(p.activeTab).toBeLessThan(p.tabs.length);
          for (const tab of p.tabs) expect(new Set(tab.selection).size).toBe(tab.selection.length);
        }
        await Promise.resolve();
      }),
    );
  });
});

describe("names that are not valid UTF-8", () => {
  it("selects byte names by exact bytes, apart from text names", () => {
    const state = [
      { type: "toggleSelection", name: { bytes: "Yf8=" } },
      { type: "toggleSelection", name: "a" },
      { type: "toggleSelection", name: { bytes: "Yf8=" } },
    ] as const;
    const initial = createWorkspace("l1", "r1");
    expect(activeTab(apply(initial, ...state)).selection).toEqual(["a"]);
  });
});
