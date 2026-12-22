import { MAX_TABS_PER_PANEL, type VfsPathDto } from "@fdash-app/contracts";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  currentPageIndex,
  INITIAL_PAGER_VIEW,
  type NewTabOptions,
  type PagerView,
  PLACES_PAGER_VIEW,
  pages,
  pagesToRender,
  shownTabId,
  singleTabStrip,
  snapToPage,
  stripNeighbour,
} from "./single-layout.ts";
import { workspaceReducer } from "./workspace.ts";
import {
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type WorkspaceAction,
  type WorkspaceState,
} from "./workspace-state.ts";

const docs: VfsPathDto = { rootId: "media", segments: ["docs"] };
const home: VfsPathDto = { rootId: "home", segments: [] };

/** Left: l1, l2 (docs, active); right: r1, r2 (active); the left panel is active. */
function workspace(): WorkspaceState {
  const apply = (state: WorkspaceState, ...actions: WorkspaceAction[]) =>
    actions.reduce(workspaceReducer, state);
  const open = (panel: 0 | 1, id: string): WorkspaceAction => ({
    type: "openTab",
    panel,
    id,
    location: null,
    defaults: DEFAULT_TAB_DEFAULTS,
  });
  return apply(
    createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }),
    open(1, "r2"),
    open(0, "l2"),
    { type: "navigate", location: docs },
    { type: "select", names: ["a.txt"], mode: "replace" },
  );
}

function options(start: NewTabOptions["newTabStart"] = "currentFolder"): NewTabOptions {
  let next = 0;
  return {
    newTabId: () => {
      next += 1;
      return `n${next}`;
    },
    tabDefaults: DEFAULT_TAB_DEFAULTS,
    newTabStart: start,
    home,
  };
}

function snap(state: WorkspaceState, index: number, start?: NewTabOptions["newTabStart"]) {
  const { actions, view } = snapToPage(state, index, options(start));
  return { state: actions.reduce(workspaceReducer, state), view };
}

const ids = (state: WorkspaceState, view: PagerView = INITIAL_PAGER_VIEW) =>
  pagesToRender(state, view).map(({ page }) => (page.kind === "tab" ? page.tabId : page.kind));

describe("single tab strip", () => {
  it("shows the first panel's tabs, a separator, then the second panel's", () => {
    expect(singleTabStrip(workspace())).toEqual([
      { kind: "tab", tabId: "l1", panel: 0 },
      { kind: "tab", tabId: "l2", panel: 0 },
      { kind: "separator" },
      { kind: "tab", tabId: "r1", panel: 1 },
      { kind: "tab", tabId: "r2", panel: 1 },
    ]);
  });

  it("makes the panel owning the shown tab the active one", () => {
    const state = workspaceReducer(workspace(), { type: "activateTab", tabId: "r1" });
    expect(state.activePanel).toBe(1);
    expect(shownTabId(state)).toBe("r1");
  });

  it("walks the strip across panels and wraps around", () => {
    expect(stripNeighbour(workspace(), 1)).toBe("r1");
    expect(stripNeighbour(workspace(), -2)).toBe("r2");
    expect(stripNeighbour(workspace(), 4)).toBe("l2");
  });
});

describe("paging", () => {
  it("frames the tabs with the places and New tab phantom pages", () => {
    expect(pages(workspace()).map((page) => (page.kind === "tab" ? page.tabId : page.kind))).toEqual([
      "places",
      "l1",
      "l2",
      "r1",
      "r2",
      "newTab",
    ]);
  });

  it("leaves out New tab while the active panel holds the most tabs it may (M4-4)", () => {
    let state = workspace();
    for (let index = 3; index <= MAX_TABS_PER_PANEL + 2; index += 1) {
      state = workspaceReducer(state, {
        type: "openTab",
        panel: 0,
        id: `l${index}`,
        location: null,
        defaults: DEFAULT_TAB_DEFAULTS,
      });
    }
    expect(state.panels[0].tabs).toHaveLength(MAX_TABS_PER_PANEL);
    expect(pages(state).at(-1)).toEqual({ kind: "tab", tabId: "r2", panel: 1 });
    const right = workspaceReducer(state, { type: "activateTab", tabId: "r1" });
    expect(pages(right).at(-1)).toEqual({ kind: "newTab" });
  });

  it("renders only the page in view and its direct neighbours", () => {
    expect(ids(workspace())).toEqual(["l1", "l2", "r1"]);
    const first = workspaceReducer(workspace(), { type: "activateTab", tabId: "l1" });
    expect(ids(first)).toEqual(["places", "l1", "l2"]);
    expect(ids(first, { placesShown: true })).toEqual(["places", "l1"]);
    const last = workspaceReducer(workspace(), { type: "activateTab", tabId: "r2" });
    expect(ids(last)).toEqual(["r1", "r2", "newTab"]);
  });

  it("snapping to a tab shows it", () => {
    const { state, view } = snap(workspace(), 3);
    expect(shownTabId(state)).toBe("r1");
    expect(view).toEqual({ placesShown: false });
  });

  it("snapping to the places page shows it without changing tabs", () => {
    const before = workspace();
    const { state, view } = snap(before, 0);
    expect(state).toBe(before);
    expect(view).toEqual({ placesShown: true });
    expect(currentPageIndex(state, view)).toBe(0);
    // Back from the places page to the first tab.
    expect(snap(state, 1).view).toEqual({ placesShown: false });
  });

  it("the places page opened from any tab has that tab as its only neighbour, so leaving goes straight back", () => {
    const state = workspaceReducer(workspace(), { type: "activateTab", tabId: "r1" });
    expect(ids(state, PLACES_PAGER_VIEW)).toEqual(["places", "r1"]);
    const { actions, view } = snapToPage(state, 1, options(), PLACES_PAGER_VIEW);
    expect(view).toEqual(INITIAL_PAGER_VIEW);
    expect(actions.reduce(workspaceReducer, state).activePanel).toBe(state.activePanel);
    expect(shownTabId(actions.reduce(workspaceReducer, state))).toBe("r1");
  });

  it("snapping to New tab opens a copy of the current folder or the home root in the active panel", () => {
    const last = workspaceReducer(workspace(), { type: "navigate", location: docs });
    const atEnd = snap(snap(last, 4).state, 5);
    expect(activeTab(atEnd.state)).toMatchObject({ id: "n1", location: null });
    const fromDocs = workspaceReducer(snap(last, 4).state, { type: "navigate", location: docs });
    const copy = snap(fromDocs, 5);
    expect(copy.state.activePanel).toBe(1);
    expect(activeTab(copy.state)).toMatchObject({ id: "n1", location: docs, selection: [] });
    expect(pages(copy.state).at(-2)).toEqual({ kind: "tab", tabId: "n1", panel: 1 });
    expect(currentPageIndex(copy.state, copy.view)).toBe(5);
    const homeTab = snap(fromDocs, 5, "homeRoot");
    expect(activeTab(homeTab.state).location).toEqual(home);
  });

  it("never drops tabs or selections while paging, and always renders the page in view", async () => {
    await fc.assert(
      fc.property(fc.array(fc.nat({ max: 12 }), { maxLength: 30 }), (snaps) => {
        let counter = 0;
        const unique: NewTabOptions = {
          ...options(),
          newTabId: () => {
            counter += 1;
            return `p${counter}`;
          },
        };
        let state = workspace();
        let view = INITIAL_PAGER_VIEW;
        for (const target of snaps) {
          const before = state;
          const count = pages(state).length;
          const snapped = snapToPage(state, target % count, unique);
          state = snapped.actions.reduce(workspaceReducer, state);
          view = snapped.view;
          const tabsBefore = before.panels.flatMap((panel) => panel.tabs.map((tab) => tab.id));
          const tabsAfter = state.panels.flatMap((panel) => panel.tabs.map((tab) => tab.id));
          expect(tabsBefore.every((id) => tabsAfter.includes(id))).toBe(true);
          expect(tabsAfter.length - tabsBefore.length).toBe(target % count === count - 1 ? 1 : 0);
          const rendered = pagesToRender(state, view).map(({ index }) => index);
          const current = currentPageIndex(state, view);
          expect(rendered).toContain(current);
          expect(rendered.every((index) => Math.abs(index - current) <= 1)).toBe(true);
        }
        const l2 = state.panels[0].tabs.find((tab) => tab.id === "l2");
        expect(l2?.selection).toEqual(["a.txt"]);
      }),
    );
  });
});
