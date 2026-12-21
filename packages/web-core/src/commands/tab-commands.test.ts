import { type BookmarkDto, MAX_TABS_PER_PANEL, type TabSetDto, type VfsPathDto } from "@fdash/contracts";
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
const music: VfsPathDto = { rootId: "media", segments: ["Music"] };
const set: TabSetDto = { id: "s1", name: "Work", panels: [[music], [movies]], updatedAt: 1, revision: 1 };

/** The last segment of a test path (all are text). */
const name = (path: VfsPathDto): string => {
  const last = path.segments.at(-1);
  return typeof last === "string" ? last : "";
};

function setup(options: { bookmarks?: readonly BookmarkDto[]; location?: VfsPathDto | null } = {}) {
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
    openFile: () => undefined,
    downloadFile: () => undefined,
    refresh: async () => true,
    editPath: () => undefined,
    showInfo: () => undefined,
    bookmarks: options.bookmarks ?? [],
    tabSets: [set],
    setHome: (path) => void calls.push(`home ${name(path)}`),
    saveTabSet: () => void calls.push("save set"),
    addBookmark: (path) => void calls.push(`add ${name(path)}`),
    removeBookmark: (path) => void calls.push(`remove ${name(path)}`),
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

  it("bookmarks the tab's folder, then offers only to remove it", async () => {
    const fresh = setup();
    expect(fresh.registry.isEnabled("bookmark.add", fresh.context())).toBe(true);
    expect(fresh.registry.isEnabled("bookmark.remove", fresh.context())).toBe(false);
    await fresh.registry.execute("bookmark.add", fresh.context());
    expect(fresh.calls).toEqual(["add Movies"]);

    const marked = setup({ bookmarks: [{ path: movies }] });
    expect(marked.registry.isEnabled("bookmark.add", marked.context())).toBe(false);
    await marked.registry.execute("bookmark.remove", marked.context());
    expect(marked.calls).toEqual(["remove Movies"]);
  });

  it("opens a hotlist bookmark in the active tab, or in a new tab when that one is locked", async () => {
    const plain = setup();
    expect(plain.registry.isEnabled("bookmark.open", plain.context())).toBe(false);
    await plain.registry.execute("bookmark.open", plain.context({ targetBookmark: music }));
    const tab = plain.workspace().panels[0].tabs[0];
    expect(tab?.location).toEqual(music);

    const locked = setup();
    locked.context().dispatch({ type: "setLocked", tabId: "l1", locked: true });
    await locked.registry.execute("bookmark.open", locked.context({ targetBookmark: music }));
    const panel = locked.workspace().panels[0];
    expect(panel.tabs.map((candidate) => candidate.location)).toEqual([movies, music]);
    expect(panel.activeTabId).toBe("n1");
  });

  it("needs a folder for home, bookmarks, copying the path and saving a set", async () => {
    const roots = setup({ location: null });
    for (const id of ["tab.setHome", "bookmark.add", "path.copy", "tabSet.save"])
      expect(roots.registry.isEnabled(id, roots.context()), id).toBe(false);
    const folder = setup();
    await folder.registry.execute("tab.setHome", folder.context());
    await folder.registry.execute("path.copy", folder.context());
    await folder.registry.execute("tabSet.save", folder.context());
    expect(folder.calls).toEqual(["home Movies", "copy Movies", "save set"]);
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

  it("opens the saved set the command names", async () => {
    const { registry, context, workspace } = setup();
    expect(registry.isEnabled("tabSet.open", context())).toBe(false);
    expect(registry.isEnabled("tabSet.open", context({ targetTabSetId: "s1" }))).toBe(true);
    await registry.execute("tabSet.open", context({ targetTabSetId: "s1" }));
    expect(workspace().panels.map((panel) => panel.tabs.map((tab) => tab.location))).toEqual([
      [music],
      [movies],
    ]);
  });
});
