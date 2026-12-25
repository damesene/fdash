import { MAX_TABS_PER_PANEL, type VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { folderIn } from "../testing/index.ts";
import { workspaceReducer } from "./workspace.ts";
import {
  encodeWorkspaceLayout,
  migrateWorkspaceLayout,
  restoreWorkspace,
  WORKSPACE_LAYOUT_SCHEMA_VERSION,
} from "./workspace-layout.ts";
import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  folderOf,
  type TabDefaults,
  type WorkspaceState,
} from "./workspace-state.ts";

const path = (...segments: string[]): VfsPathDto => ({ rootId: "media", segments });
const defaults: TabDefaults = { sort: { key: "size", dir: "desc" }, viewMode: "compact", showHidden: true };

function ids() {
  let next = 0;
  return {
    panels: ["left", "right"] as const,
    newTabId: () => {
      next += 1;
      return `t${next}`;
    },
  };
}

/** Two tabs left and two right in different folders, the second right tab active and locked. */
function sample(): WorkspaceState {
  const steps = [
    { type: "navigate", location: path("a") },
    { type: "setCursor", name: "x.txt" },
    { type: "openTab", panel: 0, id: "l2", location: path("b"), defaults },
    { type: "activateTab", tabId: "l1" },
    { type: "focusPanel", panel: 1 },
    { type: "navigate", location: path("c") },
    { type: "openTab", panel: 1, id: "r2", location: path("d", { bytes: "/w==" } as never), defaults },
    { type: "setSort", sort: { key: "mtime", dir: "asc" } },
    { type: "setLocked", tabId: "r2", locked: true },
  ] as const;
  return steps.reduce(
    (state, action) => workspaceReducer(state, action),
    createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }, defaults),
  );
}

const strip = (state: WorkspaceState) =>
  state.panels.map((panel) => ({
    active: panel.tabs.findIndex((tab) => tab.id === panel.activeTabId),
    tabs: panel.tabs.map((tab) => {
      const { history: _history, ...folder } = folderIn(tab);
      return { ...folder, locked: tab.locked };
    }),
  }));

describe("the stored workspace", () => {
  it("round-trips tabs, folders, cursors, locks, view options and the active tab and panel", () => {
    const state = sample();
    const stored = JSON.parse(JSON.stringify(encodeWorkspaceLayout(state, defaults))) as unknown;
    const restored = restoreWorkspace(stored, ids());
    expect(restored?.tabDefaults).toEqual(defaults);
    expect(restored?.workspace.activePanel).toBe(1);
    expect(strip(restored?.workspace ?? state)).toEqual(strip(state));
    expect(restored?.workspace.panels[1].tabs.map((tab) => tab.id)).toEqual(["t3", "t4"]);
  });

  it("keeps history and selection out", () => {
    let state = workspaceReducer(sample(), { type: "select", names: ["x"], mode: "replace" });
    state = workspaceReducer(state, { type: "navigate", location: path("e") });
    const stored = encodeWorkspaceLayout(state, defaults);
    expect(JSON.stringify(stored)).not.toContain('"history"');
    const tab = restoreWorkspace(stored, ids())?.workspace.panels[1].tabs[1];
    expect(folderIn(tab).history).toEqual({ back: [], forward: [] });
    expect(folderIn(tab).selection).toEqual([]);
  });

  it("keeps every tab and the active one: a panel never holds more than a tab set may (M4-4)", () => {
    let state = createWorkspace({ panels: ["left", "right"], tabs: ["l0", "r0"] });
    for (let index = 1; index <= MAX_TABS_PER_PANEL + 5; index += 1) {
      state = workspaceReducer(state, {
        type: "openTab",
        panel: 0,
        id: `l${index}`,
        location: path(`${index}`),
        defaults: DEFAULT_TAB_DEFAULTS,
      });
    }
    expect(state.panels[0].tabs).toHaveLength(MAX_TABS_PER_PANEL);
    const stored = encodeWorkspaceLayout(state, DEFAULT_TAB_DEFAULTS);
    expect(stored.panels[0].tabs).toHaveLength(MAX_TABS_PER_PANEL);
    expect(stored.panels[0].activeTab).toBe(MAX_TABS_PER_PANEL - 1);
    const restored = restoreWorkspace(stored, ids())?.workspace.panels[0];
    expect(restored?.tabs).toHaveLength(MAX_TABS_PER_PANEL);
    expect(restored?.activeTabId).toBe(restored?.tabs.at(-1)?.id);
  });

  it("walks migration steps up to the current version and stops on a step that makes no progress (M4-20)", () => {
    const current = encodeWorkspaceLayout(sample(), defaults);
    const steps = {
      [WORKSPACE_LAYOUT_SCHEMA_VERSION - 1]: (stored: Record<string, unknown>) => ({
        ...stored,
        schemaVersion: WORKSPACE_LAYOUT_SCHEMA_VERSION,
      }),
    };
    const older = { ...current, schemaVersion: WORKSPACE_LAYOUT_SCHEMA_VERSION - 1 };
    expect(migrateWorkspaceLayout(older, steps)).toEqual(current);
    const stuck = { [WORKSPACE_LAYOUT_SCHEMA_VERSION - 1]: (stored: Record<string, unknown>) => stored };
    expect(migrateWorkspaceLayout(older, stuck)).toBeUndefined();
  });

  it("is versioned: the current version reads, unknown and newer versions do not", () => {
    const stored = encodeWorkspaceLayout(sample(), defaults);
    expect(stored.schemaVersion).toBe(WORKSPACE_LAYOUT_SCHEMA_VERSION);
    expect(migrateWorkspaceLayout(stored)).toBe(stored);
    expect(
      migrateWorkspaceLayout({ ...stored, schemaVersion: WORKSPACE_LAYOUT_SCHEMA_VERSION + 1 }),
    ).toBeUndefined();
    expect(migrateWorkspaceLayout({ ...stored, schemaVersion: undefined })).toBeUndefined();
    expect(restoreWorkspace({ ...stored, schemaVersion: 0 }, ids())).toBeUndefined();
  });

  it("falls back to a fresh workspace when nothing usable is stored", () => {
    for (const value of [
      undefined,
      null,
      "text",
      42,
      [],
      { schemaVersion: 1 },
      { schemaVersion: 1, panels: "x" },
    ]) {
      expect(restoreWorkspace(value, ids())).toBeUndefined();
    }
  });

  it("reads version 1, where every tab was a folder without a kind", () => {
    const tab = { location: path("a"), cursor: "x.txt", locked: true, ...defaults };
    const restored = restoreWorkspace(
      {
        schemaVersion: 1,
        activePanel: 1,
        tabDefaults: defaults,
        panels: [
          { activeTab: 0, tabs: [tab] },
          {
            activeTab: 1,
            tabs: [
              { ...tab, locked: false },
              { ...tab, location: null },
            ],
          },
        ],
      },
      ids(),
    );
    const [left, right] = restored?.workspace.panels ?? [];
    expect(left?.tabs[0]?.locked).toBe(true);
    expect(folderIn(left?.tabs[0])).toMatchObject({ location: path("a"), cursor: "x.txt", ...defaults });
    expect(right?.tabs.map((shown) => [folderIn(shown).location, shown.locked])).toEqual([
      [path("a"), false],
      [null, true],
    ]);
    expect(right?.activeTabId).toBe("t3");
  });

  it("drops a tab of a kind this version does not have", () => {
    const stored = encodeWorkspaceLayout(sample(), defaults);
    const [left, right] = stored.panels;
    const unknown = { kind: "hologram", dataVersion: 1, data: {}, locked: false };
    const restored = restoreWorkspace(
      { ...stored, panels: [{ tabs: [unknown, ...left.tabs], activeTab: 0 }, right] },
      ids(),
    );
    expect(restored?.workspace.panels[0].tabs).toHaveLength(left.tabs.length);
    expect(restored?.workspace.panels[0].activeTabId).toBe("t1");
  });

  it("mends damaged parts: bad tabs are dropped, empty panels show the roots, fields take defaults", () => {
    const restored = restoreWorkspace(
      {
        schemaVersion: 1,
        activePanel: 7,
        tabDefaults: "broken",
        panels: [
          {
            activeTab: 1,
            tabs: [
              { location: { rootId: 5 } },
              { location: path("ok"), sort: { key: "colour", dir: "up" }, viewMode: "huge", cursor: 3 },
            ],
          },
          { activeTab: 9, tabs: "none" },
        ],
      },
      ids(),
    );
    expect(restored?.tabDefaults).toEqual(DEFAULT_TAB_DEFAULTS);
    const workspace = restored?.workspace;
    expect(workspace?.activePanel).toBe(0);
    expect(workspace?.panels[0].tabs).toHaveLength(1);
    expect(workspace?.panels[0].tabs[0]).toMatchObject({
      kindData: { location: path("ok"), cursor: null, sort: DEFAULT_TAB_DEFAULTS.sort, viewMode: "details" },
      locked: false,
    });
    expect(workspace?.panels[0].activeTabId).toBe(workspace?.panels[0].tabs[0]?.id);
    expect(workspace?.panels[1].tabs.map(folderOf)).toEqual([null]);
    expect(workspace?.panels[1].activeTabId).toBe(workspace?.panels[1].tabs[0]?.id);
  });
});
