import { MAX_TABS_PER_PANEL, type VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type WorkspaceAction,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { CommandRegistry } from "./command-registry.ts";
import { TAB_MENU_COMMANDS, type TabMenuContext } from "./tab-commands.ts";
import { TAB_STRIP_COMMANDS } from "./tab-strip-commands.ts";

const movies: VfsPathDto = { rootId: "media", segments: ["Movies"] };

/** The last segment of a test path (all are text). */
const name = (path: VfsPathDto): string => {
  const last = path.segments.at(-1);
  return typeof last === "string" ? last : "";
};

function setup(options: { location?: VfsPathDto | null } = {}) {
  const registry = new CommandRegistry<TabMenuContext>();
  for (const command of [...TAB_MENU_COMMANDS, ...TAB_STRIP_COMMANDS]) registry.register(command);
  let workspace: WorkspaceState = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  const location = options.location === undefined ? movies : options.location;
  if (location !== null) workspace = workspaceReducer(workspace, { type: "navigate", location });
  let next = 0;
  const calls: string[] = [];
  const context = (extra: Partial<TabMenuContext> = {}): TabMenuContext => ({
    workspace,
    dispatch: (action: WorkspaceAction) => {
      workspace = workspaceReducer(workspace, action);
    },
    newTabId: () => `n${++next}`,
    tabDefaults: DEFAULT_TAB_DEFAULTS,
    rowsOf: () => [],
    pageSize: 10,
    mountFile: async () => false,
    downloadFile: () => undefined,
    refresh: async () => true,
    editPath: () => undefined,
    showInfo: () => undefined,
    setHome: (path) => void calls.push(`home ${path === null ? "roots" : name(path)}`),
    homeFolder: null,
    copyPath: (path) => void calls.push(`copy ${name(path)}`),
    ...extra,
  });
  return { registry, context, calls, workspace: () => workspace };
}

describe("tab menu commands", () => {
  it("opens no tab past the most a panel holds; New tab and Duplicate are disabled there (M4-4)", async () => {
    const full = setup();
    for (let count = 1; count < MAX_TABS_PER_PANEL; count += 1) {
      expect(full.registry.isEnabled("tab.new", full.context())).toBe(true);
      await full.registry.execute("tab.new", full.context());
    }
    expect(full.workspace().panels[0].tabs).toHaveLength(MAX_TABS_PER_PANEL);
    expect(full.registry.isEnabled("tab.new", full.context())).toBe(false);
    expect(full.registry.isEnabled("tab.duplicate", full.context())).toBe(false);
    const before = full.workspace();
    full.context().dispatch({ type: "duplicateTab", tabId: before.panels[0].activeTabId, id: "x" });
    full.context().dispatch({
      type: "openTab",
      panel: 0,
      id: "y",
      location: null,
      defaults: DEFAULT_TAB_DEFAULTS,
    });
    expect(full.workspace()).toBe(before);
    expect(
      full.registry.isEnabled("tab.new", full.context({ workspace: { ...before, activePanel: 1 } })),
    ).toBe(true);
  });

  it("needs a folder for copying the path; the roots overview may be home", async () => {
    const roots = setup({ location: null });
    expect(roots.registry.isEnabled("path.copy", roots.context())).toBe(false);
    expect(roots.registry.isEnabled("tab.setHome", roots.context())).toBe(true);
    await roots.registry.execute("tab.setHome", roots.context());
    expect(roots.calls).toEqual(["home roots"]);
    const folder = setup();
    await folder.registry.execute("tab.setHome", folder.context());
    await folder.registry.execute("path.copy", folder.context());
    expect(folder.calls).toEqual(["home Movies", "copy Movies"]);
  });

  it("duplicates the active tab and closes the others", async () => {
    const { registry, context, workspace } = setup();
    expect(registry.isEnabled("tab.closeOthers", context())).toBe(false);
    await registry.execute("tab.duplicate", context());
    expect(workspace().panels[0].tabs.map((tab) => tab.id)).toEqual(["l1", "n1"]);
    expect(registry.isEnabled("tab.closeOthers", context())).toBe(true);
    await registry.execute("tab.closeOthers", context());
    expect(workspace().panels[0].tabs.map((tab) => tab.id)).toEqual(["n1"]);
  });

  it("copies the active tab to the other panel and keeps the keyboard here", async () => {
    const { registry, context, workspace } = setup();
    await registry.execute("tab.copyToOther", context());
    expect(workspace().activePanel).toBe(0);
    expect(workspace().panels[1].tabs.map((tab) => tab.location)).toEqual([null, movies]);
    expect(workspace().panels[1].activeTabId).toBe("n1");
  });

  it("closes all tabs but each panel's active one and the locked ones", async () => {
    const { registry, context, workspace } = setup();
    expect(registry.isEnabled("tab.closeAll", context())).toBe(false);
    await registry.execute("tab.duplicate", context());
    await registry.execute("tab.duplicate", context());
    await registry.execute("tab.copyToOther", context());
    context().dispatch({ type: "setLocked", tabId: "l1", locked: true });
    expect(registry.isEnabled("tab.closeAll", context())).toBe(true);
    await registry.execute("tab.closeAll", context());
    expect(workspace().panels.map((panel) => panel.tabs.map((tab) => tab.id))).toEqual([
      ["l1", "n2"],
      ["n3"],
    ]);
    expect(workspace().activePanel).toBe(0);
  });

  it("goes home in the active panel with a fresh trail; the roots while no home is set", async () => {
    const music: VfsPathDto = { rootId: "media", segments: ["Music"] };
    const { registry, context, workspace } = setup();
    expect(registry.isEnabled("navigate.home", context())).toBe(true);
    await registry.execute("navigate.home", context());
    expect(workspace().panels[0].tabs.map((tab) => tab.location)).toEqual([null]);
    await registry.execute("navigate.home", context({ homeFolder: music }));
    expect(workspace().panels[0].tabs.map((tab) => [tab.location, tab.trail])).toEqual([[music, music]]);
    // A locked tab keeps its folder: home opens in a new tab.
    context().dispatch({ type: "setLocked", tabId: "l1", locked: true });
    await registry.execute("navigate.home", context({ homeFolder: movies }));
    expect(workspace().panels[0].tabs.map((tab) => tab.location)).toEqual([music, movies]);
  });
});
