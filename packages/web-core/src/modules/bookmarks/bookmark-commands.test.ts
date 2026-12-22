import type { BookmarkDto, VfsPathDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import type { BrowseContext } from "../../commands/browse-context.ts";
import { CommandRegistry } from "../../commands/command-registry.ts";
import { workspaceReducer } from "../../workspace/workspace.ts";
import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type WorkspaceAction,
  type WorkspaceState,
} from "../../workspace/workspace-state.ts";
import { BOOKMARK_ROW_ITEMS, bookmarkCommands } from "./bookmark-commands.ts";
import { bookmarkId } from "./bookmark-list.ts";

const movies: VfsPathDto = { rootId: "media", segments: ["Movies"] };
const music: VfsPathDto = { rootId: "media", segments: ["Music"] };
/** The last segment of a test path (all are text). */
const name = (path: VfsPathDto): string => {
  const last = path.segments.at(-1);
  return typeof last === "string" ? last : "";
};

function setup(options: { bookmarks?: readonly BookmarkDto[]; location?: VfsPathDto | null } = {}) {
  const calls: string[] = [];
  const list = options.bookmarks ?? [];
  const registry = new CommandRegistry<BrowseContext>();
  for (const command of bookmarkCommands({
    bookmarks: () => list,
    add: (path) => void calls.push(`add ${name(path)}`),
    remove: (path) => void calls.push(`remove ${name(path)}`),
    move: (path, by) => void calls.push(`move ${name(path)} ${by}`),
    openHotlist: () => void calls.push("hotlist"),
  })) {
    registry.register(command);
  }
  let workspace: WorkspaceState = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  const location = options.location === undefined ? movies : options.location;
  if (location !== null) workspace = workspaceReducer(workspace, { type: "navigate", location });
  let next = 0;
  const context = (target?: VfsPathDto): BrowseContext => ({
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
    ...(target === undefined ? {} : { targetItem: bookmarkId(target) }),
  });
  return { registry, context, calls, workspace: () => workspace };
}

describe("the bookmarks module's commands", () => {
  it("bookmark the tab's folder, then offer only to remove it", async () => {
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

  it("need a folder: the roots overview cannot be bookmarked", () => {
    const roots = setup({ location: null });
    expect(roots.registry.isEnabled("bookmark.add", roots.context())).toBe(false);
    expect(roots.registry.isEnabled("bookmark.remove", roots.context())).toBe(false);
  });

  it("open a hotlist bookmark in the active tab, or in a new tab when that one is locked", async () => {
    const bookmarks = [{ path: music }];
    const plain = setup({ bookmarks });
    expect(plain.registry.isEnabled("bookmark.open", plain.context())).toBe(false);
    await plain.registry.execute("bookmark.open", plain.context(music));
    expect(plain.workspace().panels[0].tabs[0]?.location).toEqual(music);

    const locked = setup({ bookmarks });
    locked.context().dispatch({ type: "setLocked", tabId: "l1", locked: true });
    await locked.registry.execute("bookmark.open", locked.context(music));
    const panel = locked.workspace().panels[0];
    expect(panel.tabs.map((candidate) => candidate.location)).toEqual([movies, music]);
    expect(panel.activeTabId).toBe("n1");
  });

  it("move the target bookmark up or down and remove it", async () => {
    const { registry, calls, context } = setup({ bookmarks: [{ path: movies }, { path: music }] });
    await registry.execute("bookmark.moveDown", context(movies));
    await registry.execute("bookmark.moveUp", context(music));
    await registry.execute("bookmark.removeItem", context(music));
    await registry.execute("bookmarks.hotlist", context());
    expect(calls).toEqual(["move Movies 1", "move Music -1", "remove Music", "hotlist"]);
  });

  it("enable a row's buttons only where they change something, and never without a target", () => {
    const { registry, context } = setup({ bookmarks: [{ path: movies }, { path: music }] });
    const enabled = (target?: VfsPathDto) =>
      BOOKMARK_ROW_ITEMS.map((item) => registry.isEnabled(item.commandId, context(target)));
    // Move up, Move down, Remove.
    expect(enabled(movies)).toEqual([false, true, true]);
    expect(enabled(music)).toEqual([true, false, true]);
    expect(enabled({ rootId: "media", segments: ["Gone"] })).toEqual([false, false, false]);
    expect(enabled()).toEqual([false, false, false]);
  });
});
