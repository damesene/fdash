import { MAX_TABS_PER_PANEL, type VfsPathDto } from "@fdash-app/contracts";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { folderIn } from "../testing/index.ts";
import {
  currentPageIndex,
  type NewTabOptions,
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
  return snapToPage(state, index, options(start)).reduce(workspaceReducer, state);
}

const ids = (state: WorkspaceState) =>
  pagesToRender(state).map(({ page }) => (page.kind === "tab" ? page.tabId : page.kind));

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
  it("follows the tabs with the New tab phantom page; the places view is no page", () => {
    expect(pages(workspace()).map((page) => (page.kind === "tab" ? page.tabId : page.kind))).toEqual([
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
    expect(ids(first)).toEqual(["l1", "l2"]);
    const last = workspaceReducer(workspace(), { type: "activateTab", tabId: "r2" });
    expect(ids(last)).toEqual(["r1", "r2", "newTab"]);
  });

  it("snapping to a tab shows it", () => {
    const state = snap(workspace(), 2);
    expect(shownTabId(state)).toBe("r1");
    expect(currentPageIndex(state)).toBe(2);
  });

  it("snapping to New tab opens a copy of the current folder or the home root in the active panel", () => {
    const last = workspaceReducer(workspace(), { type: "navigate", location: docs });
    const atEnd = snap(snap(last, 3), 4);
    expect(activeTab(atEnd)).toMatchObject({ id: "n1", kindData: { location: null } });
    const fromDocs = workspaceReducer(snap(last, 3), { type: "navigate", location: docs });
    const copy = snap(fromDocs, 4);
    expect(copy.activePanel).toBe(1);
    expect(activeTab(copy)).toMatchObject({ id: "n1", kindData: { location: docs, selection: [] } });
    expect(pages(copy).at(-2)).toEqual({ kind: "tab", tabId: "n1", panel: 1 });
    expect(currentPageIndex(copy)).toBe(4);
    const homeTab = snap(fromDocs, 4, "homeRoot");
    expect(folderIn(activeTab(homeTab)).location).toEqual(home);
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
        for (const target of snaps) {
          const before = state;
          const count = pages(state).length;
          state = snapToPage(state, target % count, unique).reduce(workspaceReducer, state);
          const tabsBefore = before.panels.flatMap((panel) => panel.tabs.map((tab) => tab.id));
          const tabsAfter = state.panels.flatMap((panel) => panel.tabs.map((tab) => tab.id));
          expect(tabsBefore.every((id) => tabsAfter.includes(id))).toBe(true);
          expect(tabsAfter.length - tabsBefore.length).toBe(target % count === count - 1 ? 1 : 0);
          const rendered = pagesToRender(state).map(({ index }) => index);
          const current = currentPageIndex(state);
          expect(rendered).toContain(current);
          expect(rendered.every((index) => Math.abs(index - current) <= 1)).toBe(true);
        }
        const l2 = state.panels[0].tabs.find((tab) => tab.id === "l2");
        expect(folderIn(l2).selection).toEqual(["a.txt"]);
      }),
    );
  });
});
