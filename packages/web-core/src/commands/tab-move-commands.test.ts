import { MAX_TABS_PER_PANEL } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { buildKeymap, DEFAULT_DESKTOP_KEYMAP } from "../keymap/keymap.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type PanelIndex,
  type WorkspaceAction,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { CommandRegistry } from "./command-registry.ts";
import { TAB_MENU_COMMAND_IDS, TAB_MENU_COMMANDS, type TabMenuContext } from "./tab-commands.ts";
import { TAB_MOVE_COMMANDS } from "./tab-move-commands.ts";
import { placeTab, type TabMoveNote } from "./tab-place.ts";

const defaults = DEFAULT_TAB_DEFAULTS;
const movies = { rootId: "media", segments: ["Movies"] };

function setup(layout: "dual" | "single" = "dual") {
  const registry = new CommandRegistry<TabMenuContext>();
  for (const command of [...TAB_MOVE_COMMANDS, ...TAB_MENU_COMMANDS]) registry.register(command);
  let workspace: WorkspaceState = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  for (const action of [
    { type: "openTab", panel: 0, id: "l2", location: movies, defaults },
    { type: "openTab", panel: 1, id: "r2", location: movies, defaults },
    { type: "activateTab", tabId: "l2" },
  ] as const) {
    workspace = workspaceReducer(workspace, action);
  }
  let next = 0;
  const notes: TabMoveNote[] = [];
  const context = (): TabMenuContext => ({
    layout,
    workspace,
    dispatch: (action: WorkspaceAction) => {
      workspace = workspaceReducer(workspace, action);
    },
    newTabId: () => `n${++next}`,
    tabDefaults: defaults,
    rowsOf: () => [],
    pageSize: 10,
    mountFile: async () => false,
    downloadFile: () => undefined,
    refresh: async () => true,
    editPath: () => undefined,
    showInfo: () => undefined,
    noteTabMove: (note) => void notes.push(note),
    setHome: () => undefined,
    homeFolder: null,
    copyPath: () => undefined,
  });
  const ids = (panel: PanelIndex) => workspace.panels[panel].tabs.map((tab) => tab.id);
  return { registry, context, notes, ids, workspace: () => workspace };
}

describe("tab move commands", () => {
  it("moves the active tab left and right in its panel, disabled at the ends (dual layout)", async () => {
    const { registry, context, ids, notes } = setup();
    expect(registry.isEnabled("tab.moveRight", context())).toBe(false);
    await registry.execute("tab.moveLeft", context());
    expect(ids(0)).toEqual(["l2", "l1"]);
    expect(notes.at(-1)).toEqual({ kind: "moved", panel: 0, position: 1, count: 2 });
    expect(registry.isEnabled("tab.moveLeft", context())).toBe(false);
    await registry.execute("tab.moveRight", context());
    expect(ids(0)).toEqual(["l1", "l2"]);
    expect(notes.at(-1)).toEqual({ kind: "moved", panel: 0, position: 2, count: 2 });
  });

  it("crosses the separator of the single layout's strip", async () => {
    const { registry, context, ids, workspace } = setup("single");
    await registry.execute("tab.moveRight", context());
    expect(ids(0)).toEqual(["l1"]);
    expect(ids(1)).toEqual(["l2", "r1", "r2"]);
    expect(workspace().activePanel).toBe(1);
    await registry.execute("tab.moveLeft", context());
    expect(ids(0)).toEqual(["l1", "l2"]);
    expect(workspace().activePanel).toBe(0);
  });

  it("moves the active tab to the other panel's end and keeps it active there", async () => {
    const { registry, context, ids, workspace, notes } = setup();
    await registry.execute("tab.moveToOther", context());
    expect(ids(1)).toEqual(["r1", "r2", "l2"]);
    expect(workspace().activePanel).toBe(1);
    expect(workspace().panels[1].activeTabId).toBe("l2");
    expect(notes.at(-1)).toEqual({ kind: "moved", panel: 1, position: 3, count: 3 });
    // The last tab of a panel leaves a new roots tab behind.
    context().dispatch({ type: "focusPanel", panel: 0 });
    await registry.execute("tab.moveToOther", context());
    expect(ids(0)).toEqual(["n1"]);
    expect(workspace().panels[0].tabs[0]?.location).toBeNull();
    expect(ids(1)).toEqual(["r1", "r2", "l2", "l1"]);
  });

  it("refuses with a message when the other panel is full", async () => {
    const { registry, context, workspace, notes } = setup();
    for (let count = 2; count < MAX_TABS_PER_PANEL; count += 1) {
      context().dispatch({ type: "openTab", panel: 1, id: `x${count}`, location: null, defaults });
    }
    context().dispatch({ type: "focusPanel", panel: 0 });
    const before = workspace();
    await registry.execute("tab.moveToOther", context());
    expect(workspace()).toBe(before);
    expect(notes).toEqual([{ kind: "full", panel: 1 }]);
    await registry.execute("tab.copyToOther", context());
    expect(workspace()).toBe(before);
  });

  it("copies to the other panel's end with Copy tab to other panel; focus stays", async () => {
    const { registry, context, ids, workspace, notes } = setup();
    await registry.execute("tab.copyToOther", context());
    expect(ids(1)).toEqual(["r1", "r2", "n1"]);
    expect(workspace().activePanel).toBe(0);
    expect(notes.at(-1)).toEqual({ kind: "copied", panel: 1, position: 3, count: 3 });
  });

  it("places a dragged tab; a drop where it is does nothing", () => {
    const { context, ids, notes } = setup();
    placeTab(context(), { tabId: "l2", slot: { panel: 0, index: 2 }, copy: false });
    expect(notes).toEqual([]);
    placeTab(context(), { tabId: "r1", slot: { panel: 0, index: 1 }, copy: false });
    expect(ids(0)).toEqual(["l1", "r1", "l2"]);
    placeTab(context(), { tabId: "l1", slot: { panel: 0, index: 3 }, copy: true });
    expect(ids(0)).toEqual(["l1", "r1", "l2", "n1"]);
  });

  it("leaves a new tab on the home folder in a panel whose last tab moves out, the roots without home", () => {
    const { context, ids, workspace } = setup();
    placeTab(context(), { tabId: "r1", slot: { panel: 0, index: 0 }, copy: false });
    placeTab(
      { ...context(), homeFolder: movies },
      { tabId: "r2", slot: { panel: 0, index: 0 }, copy: false },
    );
    expect(ids(1)).toEqual(["n1"]);
    expect(workspace().panels[1].tabs[0]?.location).toEqual(movies);
    // A locked last tab moves too; without a home its panel gets the roots overview.
    context().dispatch({ type: "setLocked", tabId: "n1", locked: true });
    placeTab(context(), { tabId: "n1", slot: { panel: 0, index: 0 }, copy: false });
    expect(ids(1)).toEqual(["n2"]);
    expect(workspace().panels[1].tabs[0]?.location).toBeNull();
    expect(workspace().panels[0].tabs[0]).toMatchObject({ id: "n1", locked: true });
  });

  it("are in the tab menu and have default keys (decisions-log 2026-12-22)", () => {
    for (const id of ["tab.moveLeft", "tab.moveRight", "tab.moveToOther"]) {
      expect(TAB_MENU_COMMAND_IDS).toContain(id);
    }
    const keymap = buildKeymap(DEFAULT_DESKTOP_KEYMAP);
    expect(keymap.commandFor("Alt+Shift+Comma")).toBe("tab.moveLeft");
    expect(keymap.commandFor("Alt+Shift+Period")).toBe("tab.moveRight");
    expect(keymap.commandFor("Alt+Shift+M")).toBe("tab.moveToOther");
    expect(keymap.conflicts).toEqual([]);
  });
});
