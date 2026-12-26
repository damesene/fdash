import { MAX_TABS_PER_PANEL } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { NO_LUGGAGE } from "../../windows/tab-carrier.ts";
import { tabForWindow, workspaceTabsOwner } from "../../windows/workspace-tabs-owner.ts";
import { mountsInUse } from "../../workspace/mounts.ts";
import { workspaceReducer } from "../../workspace/workspace.ts";
import { encodeWorkspaceLayout, restoreWorkspace } from "../../workspace/workspace-layout.ts";
import {
  allTabs,
  canOpenTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type WorkspaceAction,
  type WorkspaceState,
} from "../../workspace/workspace-state.ts";
import { viewerData, withViewer } from "./viewer-kind.ts";

const defaults = DEFAULT_TAB_DEFAULTS;
const path = { rootId: "media", segments: ["a.txt"] };
const viewer = withViewer({ viewerId: "text.text", path, opener: "l1", state: null });

const apply = (state: WorkspaceState, ...actions: WorkspaceAction[]) =>
  actions.reduce(workspaceReducer, state);
const ids = (state: WorkspaceState) => state.panels.map((panel) => panel.tabs.map((tab) => tab.id));
const folder = (id: string): WorkspaceAction => ({
  type: "openTab",
  panel: 0,
  id,
  location: null,
  defaults,
  background: true,
});
const detach: WorkspaceAction = { type: "detachTab", tabId: "v", windowId: "w" };

/** `l1`, the viewer `v` opened from it, `l2`; the viewer is shown. */
const start = apply(createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }), folder("l2"), {
  type: "addTab",
  id: "v",
  kind: viewer,
  slot: { panel: 0, index: 1 },
});
const detached = apply(start, detach);

const restored = (state: WorkspaceState) => {
  let next = 0;
  const stored: unknown = JSON.parse(JSON.stringify(encodeWorkspaceLayout(state, defaults)));
  return restoreWorkspace(stored, { panels: ["left", "right"], newTabId: () => `n${++next}` });
};

describe("tabs in windows of their own", () => {
  it("leave their panel for the tab they were opened from, and are kept", () => {
    expect(ids(detached)).toEqual([["l1", "l2"], ["r1"]]);
    expect(detached.panels[0].activeTabId).toBe("l1");
    expect(detached.detached).toEqual([
      { windowId: "w", tab: { id: "v", ...viewer, locked: false }, slot: { panel: 0, index: 1 } },
    ]);
  });

  it("come back to their place, shown", () => {
    const back = apply(detached, { type: "focusPanel", panel: 1 }, { type: "attachTab", windowId: "w" });
    expect(back).toEqual(start);
  });

  it("come back to the panel they left, not that of their list, which meanwhile shows what they covered", () => {
    const beside = apply(
      createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }),
      { ...folder("r2"), panel: 1 } as WorkspaceAction,
      { type: "addTab", id: "v", kind: viewer, slot: { panel: 1, index: 2 } },
    );
    const away = apply(beside, detach);
    expect([ids(away), away.activePanel]).toEqual([[["l1"], ["r1", "r2"]], 0]);
    expect(away.panels[1].activeTabId).toBe("r1");
    const back = apply(away, { type: "attachTab", windowId: "w" });
    expect(back).toEqual(beside);
    expect(apply(back, { type: "closeTab", tabId: "v" }).panels[1].activeTabId).toBe("r1");
  });

  it("come back to the end of a panel that has fewer tabs by now, and to the other side after a swap", () => {
    const fewer = apply(detached, { type: "swapPanels" }, { type: "attachTab", windowId: "w" });
    expect(ids(fewer)).toEqual([["r1"], ["l1", "v", "l2"]]);
    const alone = apply(
      createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }),
      { type: "addTab", id: "v", kind: viewer, slot: { panel: 0, index: 1 } },
      { type: "addTab", id: "v2", kind: viewer, slot: { panel: 0, index: 2 } },
      { type: "detachTab", tabId: "v2", windowId: "w2" },
      { type: "closeTab", tabId: "v" },
      { type: "attachTab", windowId: "w2" },
    );
    expect(ids(alone)).toEqual([["l1", "v2"], ["r1"]]);
  });

  it("go with their window, a locked one back into its panel", () => {
    expect(apply(detached, { type: "closeDetached", windowId: "w" })).toEqual({ ...detached, detached: [] });
    const locked = apply(start, { type: "setLocked", tabId: "v", locked: true }, detach, {
      type: "closeDetached",
      windowId: "w",
    });
    expect([ids(locked), locked.panels[0].activeTabId]).toEqual([[["l1", "v", "l2"], ["r1"]], "l1"]);
  });

  it("need a tab in their place when they were a panel's last", () => {
    const last = apply(start, { type: "closeTab", tabId: "l1" }, { type: "closeTab", tabId: "l2" });
    expect(apply(last, detach)).toBe(last);
    const replacement = { id: "home", location: null, defaults };
    expect(ids(apply(last, { ...detach, replacement }))).toEqual([["home"], ["r1"]]);
  });

  it("keep their place in a panel that fills up meanwhile", () => {
    const more = Array.from({ length: MAX_TABS_PER_PANEL }, (_, index) => folder(`x${index}`));
    const full = apply(detached, ...more);
    expect(full.panels[0].tabs).toHaveLength(MAX_TABS_PER_PANEL - 1);
    expect(canOpenTab(full, 0)).toBe(false);
    expect(apply(full, { type: "attachTab", windowId: "w" }).panels[0].tabs).toHaveLength(MAX_TABS_PER_PANEL);
  });

  it("are kept when they come back and both panels are full", () => {
    const [left, right] = start.panels;
    const full = (panel: typeof left, name: string) => ({
      ...panel,
      tabs: Array.from({ length: MAX_TABS_PER_PANEL }, (_, index) => ({
        ...(panel.tabs[0] as (typeof panel.tabs)[number]),
        id: `${name}${index}`,
      })),
      activeTabId: `${name}0`,
    });
    const [entry] = detached.detached;
    const state: WorkspaceState = {
      ...detached,
      panels: [full(left, "l"), full(right, "r")],
      detached: entry === undefined ? [] : [{ ...entry, tab: { ...entry.tab, locked: true } }],
    };
    expect(apply(state, { type: "attachAll" })).toBe(state);
    expect(apply(state, { type: "closeDetached", windowId: "w" })).toBe(state);
    const after = restored(state);
    expect(after?.workspace.detached).toHaveLength(1);
    expect(after?.returnedWindows).toEqual(["w"]);
  });

  it("are not doubled by undoing a tab set, and stay when one is opened", () => {
    const undone = apply(detached, {
      type: "restoreTabs",
      panels: start.panels,
      activePanel: 0,
    });
    expect(undone).toEqual(detached);
    const replaced = apply(detached, {
      type: "replaceTabs",
      panels: [[{ id: "s", location: null }], []],
      emptyIds: ["e0", "e1"],
      defaults,
    });
    expect(replaced.detached).toEqual(detached.detached);
  });

  it("take what their window shows and keep the tab they were opened from", () => {
    const other = { rootId: "media", segments: ["b.txt"] };
    let state = detached;
    const received: string[] = [];
    const owner = workspaceTabsOwner({
      context: () => ({
        workspace: state,
        dispatch: (action) => {
          state = workspaceReducer(state, action);
        },
        newTabId: () => "new",
        tabDefaults: defaults,
      }),
      stayed: () => undefined,
      carrier: { receive: (tabId) => void received.push(tabId) },
      jobsElsewhere: () => undefined,
    });
    const shown = withViewer({ viewerId: "text.text", path: other, opener: null, state: { line: 3 } });
    owner.changed("w", tabForWindow(shown));
    owner.changed("w", { kind: "viewer", dataVersion: 99, data: {} });
    owner.changed("w", { kind: "folder", dataVersion: 1, data: {} });
    const [entry] = state.detached;
    expect(entry && viewerData(entry.tab)).toEqual({
      viewerId: "text.text",
      path: other,
      opener: "l1",
      state: { line: 3 },
    });
    expect(owner.attach("w", tabForWindow(shown), NO_LUGGAGE)).toBe(true);
    expect(received).toEqual([entry?.tab.id]);
    expect(ids(state)).toEqual(ids(start));
  });

  it("are tabs again after a restart, and their windows are known", () => {
    const after = restored(detached);
    expect(after?.returnedWindows).toEqual(["w"]);
    const tabs = after === undefined ? [] : allTabs(after.workspace);
    expect(after?.workspace.detached).toEqual([]);
    expect(tabs).toHaveLength(4);
    const [first, second] = tabs;
    // Its opener is found again, though ids are new.
    expect(second && viewerData(second)).toMatchObject({ path, opener: first?.id });
    expect(after?.workspace.panels[0].activeTabId).toBe(first?.id);
  });

  it("keep the archive they show open", () => {
    const mount = { source: { rootId: "media", segments: ["a.zip"] }, providerId: "zip" };
    const inside = withViewer({ viewerId: "t", path: { ...path, mount }, opener: null, state: null });
    const state = apply(start, { type: "setTabKind", tabId: "v", kind: inside }, detach);
    expect(mountsInUse(state)).toHaveLength(1);
  });
});
