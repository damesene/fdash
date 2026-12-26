import { type EntryDto, MAX_TABS_PER_PANEL, type VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import {
  entryRows,
  nameCollator,
  type Row,
  rootRows,
  viewEntries,
  withParentRow,
} from "../listing/listing-view.ts";
import { fakeBrowseContext, folderIn } from "../testing/index.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  activeFolder,
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  folderOf,
  type PanelIndex,
  type TabLocation,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { BROWSE_COMMANDS } from "./browse-commands.ts";
import type { BrowseContext } from "./browse-context.ts";
import { commandLook } from "./command-look.ts";
import { CommandRegistry } from "./command-registry.ts";
import { navigateIn, parentOf } from "./navigation.ts";
import { whenLookup } from "./when-context.ts";

const movies: VfsPathDto = { rootId: "media", segments: ["Movies"] };

function entry(parent: VfsPathDto, name: string, kind: EntryDto["kind"] = "file"): EntryDto {
  return {
    path: { ...parent, segments: [...parent.segments, name] },
    displayName: name,
    kind,
    size: 1,
    mtimeMs: 0,
    isHidden: false,
  };
}

/** A fake core: listings per location text. */
const listings = new Map<string, EntryDto[]>([
  [
    JSON.stringify({ rootId: "media", segments: [] }),
    [entry({ rootId: "media", segments: [] }, "Movies", "directory")],
  ],
  [JSON.stringify(movies), ["a.mkv", "b.mkv", "c.mkv", "d.mkv"].map((name) => entry(movies, name))],
]);

function setup() {
  const registry = new CommandRegistry<BrowseContext>();
  for (const command of BROWSE_COMMANDS) registry.register(command);
  let workspace: WorkspaceState = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  let next = 0;
  const opened: VfsPathDto[] = [];
  const viewed: string[] = [];
  const asked: string[] = [];
  /** Names of files a VFS provider mounts on Enter, and how many viewers open a file. */
  const mountable = new Set<string>();
  let viewerCount = 0;
  const downloaded: VfsPathDto[] = [];
  const refreshed: PanelIndex[] = [];
  const edited: PanelIndex[] = [];
  const reloaded: (VfsPathDto | null)[] = [];
  /** Whether the next reloads load; a failed one shows its error in the panel instead. */
  let loads = true;
  let infos = 0;
  const rowsFor = (location: TabLocation): readonly Row[] | undefined => {
    if (location === null) {
      return rootRows([
        { path: { rootId: "media", segments: [] }, label: "Media", capabilities: {} as never },
      ]);
    }
    const entries = listings.get(JSON.stringify(location));
    return entries === undefined
      ? undefined
      : withParentRow(
          viewEntries(entryRows(entries), {
            sort: { key: "name", dir: "asc" },
            showHidden: false,
            collator: nameCollator("en"),
          }),
          location,
        );
  };
  const context = (): BrowseContext =>
    fakeBrowseContext({
      workspace,
      dispatch: (action) => {
        workspace = workspaceReducer(workspace, action);
      },
      newTabId: () => `t${++next}`,
      rowsOf: (panel) => rowsFor(folderIn(activeTab(workspace, panel)).location),
      pageSize: 3,
      mountFile: async (path) => {
        if (!mountable.has(JSON.stringify(path.segments.at(-1)))) return false;
        opened.push(path);
        return true;
      },
      viewers: {
        count: () => viewerCount,
        hasOther: () => viewerCount > 1,
        view: ({ name }) => void viewed.push(name),
        chooseViewer: ({ name }) => void asked.push(name),
      },
      downloadFile: (path) => void downloaded.push(path),
      refresh: async (panel) => {
        refreshed.push(panel);
        return loads;
      },
      reloaded: (location) => void reloaded.push(location),
      editPath: (panel) => void edited.push(panel),
      showInfo: () => {
        infos += 1;
      },
    });
  const run = async (...ids: string[]) => {
    for (const id of ids) await registry.execute(id, context());
  };
  const failReloads = () => {
    loads = false;
  };
  return {
    registry,
    context,
    run,
    state: () => workspace,
    opened,
    viewed,
    asked,
    mountable,
    setViewerCount: (count: number) => {
      viewerCount = count;
    },
    downloaded,
    refreshed,
    edited,
    reloaded,
    failReloads,
    infos: () => infos,
  };
}

describe("browse commands", () => {
  it("opens a root and a folder with Enter and goes up with the cursor on the folder left", async () => {
    const { run, state } = setup();
    await run("cursor.down", "entry.open", "entry.open");
    expect(folderIn(activeTab(state())).location).toEqual(movies);
    await run("navigate.parent");
    expect(activeTab(state())).toMatchObject({
      kindData: { location: { rootId: "media", segments: [] }, cursor: "Movies" },
    });
    await run("navigate.parent");
    expect(activeTab(state())).toMatchObject({ kindData: { location: null, cursor: "media" } });
  });

  it("Download downloads the cursor file and never opens it, an archive neither", async () => {
    const { run, opened, downloaded, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    await run("cursor.last", "entry.download");
    expect(downloaded).toEqual([{ rootId: "media", segments: ["Movies", "d.mkv"] }]);
    expect(opened).toEqual([]);
  });

  it("Download applies to one file only: a marked file, never a folder or several items", async () => {
    const { run, registry, downloaded, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    await run("cursor.last");
    context().dispatch({ type: "select", names: ["a.mkv", "b.mkv"], mode: "replace" });
    expect(registry.isEnabled("entry.download", context())).toBe(false);
    context().dispatch({ type: "select", names: ["b.mkv"], mode: "replace" });
    await run("entry.download");
    expect(downloaded).toEqual([{ rootId: "media", segments: ["Movies", "b.mkv"] }]);
    context().dispatch({ type: "select", names: [], mode: "replace" });
    context().dispatch({ type: "navigate", location: { rootId: "media", segments: [] } });
    context().dispatch({ type: "setCursor", name: "Movies" });
    expect(registry.isEnabled("entry.download", context())).toBe(false);
  });

  it("a cursor key asks for the cursor also where it stays, and nothing else that sets the cursor does", async () => {
    const { run, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    const asked = () => activeFolder(context().workspace)?.cursorAsked;
    await run("cursor.first");
    const before = asked() ?? 0;
    await run("cursor.first", "cursor.up", "cursor.pageUp");
    expect(asked()).toBe(before + 3);
    context().dispatch({ type: "setCursor", name: "c.mkv" });
    expect(asked()).toBe(before + 3);
    await run("cursor.last", "cursor.last", "cursor.down", "cursor.pageDown");
    expect(asked()).toBe(before + 7);
  });

  it("Enter mounts a file a provider opens, else shows it in its default viewer, never downloading", async () => {
    const { run, opened, viewed, asked, mountable, setViewerCount, downloaded, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    setViewerCount(2);
    await run("cursor.last", "entry.open");
    expect(viewed).toEqual(["d.mkv"]);
    mountable.add(JSON.stringify("d.mkv"));
    await run("entry.open");
    expect(opened).toEqual([{ rootId: "media", segments: ["Movies", "d.mkv"] }]);
    expect(viewed).toEqual(["d.mkv"]);
    expect(asked).toEqual([]);
    expect(downloaded).toEqual([]);
  });

  it("Enter on a file no viewer opens asks how to open it (Open with offers Download)", async () => {
    const { run, viewed, asked, downloaded, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    await run("cursor.last", "entry.open");
    expect(asked).toEqual(["d.mkv"]);
    expect(viewed).toEqual([]);
    expect(downloaded).toEqual([]);
  });

  it("moves the cursor by pages and to the ends", async () => {
    const { run, state, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    await run("cursor.pageDown");
    expect(folderIn(activeTab(state())).cursor).toBe("c.mkv");
    await run("cursor.pageDown", "cursor.first");
    // Home goes to the parent row, End to the last entry.
    expect(folderIn(activeTab(state())).cursor).toBe("..");
    await run("cursor.last");
    expect(folderIn(activeTab(state())).cursor).toBe("d.mkv");
  });

  it("toggles selection moving down, extends with Shift and selects all", async () => {
    const { run, state, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    // A folder opens with the cursor on its first entry, after the parent row.
    await run("selection.toggleAndDown", "selection.toggleAndDown");
    expect(activeTab(state())).toMatchObject({
      kindData: { selection: ["a.mkv", "b.mkv"], cursor: "c.mkv" },
    });
    await run("selection.clear", "selection.extendDown", "selection.extendDown");
    expect(activeTab(state())).toMatchObject({
      kindData: { selection: ["c.mkv", "d.mkv"], cursor: "d.mkv" },
    });
    await run("selection.all");
    expect(folderIn(activeTab(state())).selection).toHaveLength(4);
  });

  it("inverts the selection and shows the properties of the selection or the cursor item", async () => {
    const { run, state, context, registry, infos } = setup();
    expect(registry.isEnabled("selection.invert", context())).toBe(false);
    expect(registry.isEnabled("selection.info", context())).toBe(false);
    context().dispatch({ type: "navigate", location: movies });
    await run("selection.toggleAndDown", "selection.invert");
    expect(folderIn(activeTab(state())).selection).toEqual(["b.mkv", "c.mkv", "d.mkv"]);
    await run("selection.invert");
    expect(folderIn(activeTab(state())).selection).toEqual(["a.mkv"]);
    await run("selection.info");
    expect(infos()).toBe(1);
  });

  it("walks the one tab strip of both panels in the single layout", async () => {
    const { registry, state, context } = setup();
    const single = (): BrowseContext => ({ ...context(), layout: "single" });
    await registry.execute("tab.new", single());
    // Strip: l1, t1 | r1; the left panel's t1 is shown.
    await registry.execute("tab.next", single());
    expect(state()).toMatchObject({ activePanel: 1 });
    expect(activeTab(state()).id).toBe("r1");
    await registry.execute("tab.next", single());
    expect(activeTab(state()).id).toBe("l1");
    await registry.execute("tab.previous", single());
    expect(activeTab(state()).id).toBe("r1");
    await registry.execute("tab.goto2", single());
    expect(activeTab(state()).id).toBe("t1");
    expect(registry.isEnabled("tab.goto3", single())).toBe(true);
    expect(registry.isEnabled("tab.goto3", context())).toBe(false);
    // The dual layout still cycles inside the active panel.
    await registry.execute("tab.next", context());
    expect(activeTab(state()).id).toBe("l1");
  });

  it("selects nothing in the roots overview", async () => {
    const { registry, context } = setup();
    expect(await registry.execute("selection.toggleAndDown", context())).toMatchObject({
      status: "disabled",
    });
  });

  it("manages tabs: new at the same folder, cycle, go to N, lock, close", async () => {
    const { run, state, registry, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    await run("tab.new", "tab.new");
    expect(state().panels[0].tabs.map(folderOf)).toEqual([movies, movies, movies]);
    await run("tab.goto1");
    expect(activeTab(state()).id).toBe("l1");
    await run("tab.previous");
    expect(activeTab(state()).id).toBe("t2");
    await run("tab.toggleLock");
    expect(await registry.execute("tab.close", context())).toMatchObject({ status: "disabled" });
    await run("navigate.parent");
    expect(activeTab(state())).toMatchObject({
      id: "t3",
      kindData: { location: { rootId: "media", segments: [] }, cursor: "Movies" },
    });
  });

  it("opens a folder row in a background tab and closes a target tab by id", async () => {
    const { run, state, registry, context } = setup();
    await run("cursor.first");
    expect(registry.isEnabled("entry.openInNewTab", context())).toBe(true);
    await run("entry.openInNewTab");
    expect(state().panels[0].tabs.map(folderOf)).toEqual([null, { rootId: "media", segments: [] }]);
    expect(activeTab(state()).id).toBe("l1");
    // A middle click on the background tab closes it, not the active one.
    await registry.execute("tab.close", { ...context(), targetTabId: "t1" });
    expect(state().panels[0].tabs.map((tab) => tab.id)).toEqual(["l1"]);
    // The panel's last tab closes too: a new tab on the home folder (the roots without one) takes its place.
    await registry.execute("tab.close", { ...context(), targetTabId: "l1", homeFolder: movies });
    expect(state().panels[0].tabs.map((tab) => [tab.id, folderOf(tab)])).toEqual([["t2", movies]]);
    await registry.execute("tab.close", context());
    expect(state().panels[0].tabs.map((tab) => [tab.id, folderOf(tab)])).toEqual([["t3", null]]);
    context().dispatch({ type: "navigate", location: movies });
    await run("cursor.first");
    expect(registry.isEnabled("entry.openInNewTab", context())).toBe(false);
  });

  it("opens the context menu through the shell, at the cursor's row, which the list shows", async () => {
    const { registry, context, state } = setup();
    const asked = () => activeFolder(state())?.cursorAsked;
    expect(asked()).toBe(0);
    expect(registry.isEnabled("entry.contextMenu", context())).toBe(false);
    let opened = 0;
    await registry.execute("entry.contextMenu", {
      ...context(),
      openContextMenu: () => {
        opened += 1;
      },
    });
    expect(opened).toBe(1);
    expect(asked()).toBe(1);
  });

  it("goes to the buttons of the active panel, where two are shown", async () => {
    const { context } = setup();
    const asked: number[] = [];
    const command = BROWSE_COMMANDS.find(({ id }) => id === "panel.focusButtons");
    const at = { ...context(), focusButtons: (panel: number) => void asked.push(panel) };
    await command?.run(at);
    expect(asked).toEqual([0]);
    expect(command?.isEnabled?.(at)).toBe(true);
    expect(command?.isEnabled?.({ ...at, layout: "single" })).toBe(false);
  });

  it("switches and swaps panels and chooses a root for a panel", async () => {
    const { run, state, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    await run("panel.focusOther");
    expect(state().activePanel).toBe(1);
    await run("panel.swap");
    expect(folderIn(activeTab(state(), 1)).location).toEqual(movies);
    await run("root.chooseRight");
    expect(activeTab(state(), 1)).toMatchObject({ kindData: { location: null, cursor: "media" } });
  });

  it("toggles hidden files, sorts, refreshes and asks for the path field", async () => {
    const { run, state, refreshed, edited } = setup();
    await run("view.toggleHidden", "view.sortBy.size", "view.sortBy.size", "view.refresh", "path.edit");
    expect(activeTab(state())).toMatchObject({
      kindData: { showHidden: true, sort: { key: "size", dir: "desc" } },
    });
    expect(refreshed).toEqual([0]);
    expect(edited).toEqual([0]);
  });

  it("says a reload is done with the folder reloaded, and says nothing when it fails", async () => {
    const { run, refreshed, reloaded, failReloads } = setup();
    await run("view.refresh");
    expect(reloaded).toEqual([null]);
    await run("cursor.down", "entry.open", "entry.open", "view.refresh");
    expect(reloaded).toEqual([null, movies]);
    failReloads();
    await run("view.refresh");
    expect(refreshed).toEqual([0, 0, 0]);
    expect(reloaded).toEqual([null, movies]);
  });

  it("names the hidden-files and lock toggles by what they do now (variants)", async () => {
    const { run, registry, context } = setup();
    const look = (id: string) =>
      commandLook(
        registry.get(id),
        id,
        whenLookup({ ...context(), isWritable: () => true, requestAction: () => undefined }),
      );
    expect(look("view.toggleHidden")).toMatchObject({
      titleKey: "commands.view.toggleHidden",
      icon: "showHidden",
    });
    expect(look("tab.toggleLock")).toMatchObject({ titleKey: "tabMenu.lock", icon: "lock" });
    await run("view.toggleHidden", "tab.toggleLock");
    expect(look("view.toggleHidden")).toMatchObject({
      titleKey: "commands.view.hideHidden",
      icon: "hideHidden",
    });
    expect(look("tab.toggleLock")).toMatchObject({ titleKey: "tabMenu.unlock", icon: "unlock" });
    // Lists of every command (the shortcuts page) show the command's own title.
    expect(commandLook(registry.get("tab.toggleLock"), "x").titleKey).toBe("commands.tab.toggleLock");
  });

  it("does not extend a selection in the roots overview", async () => {
    const { registry, context } = setup();
    expect(await registry.execute("selection.extendDown", context())).toMatchObject({ status: "disabled" });
  });

  it("keeps a locked tab where it is for every way of navigating", async () => {
    const { run, state, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    await run("tab.toggleLock");
    // A breadcrumb or a typed path in the other panel's locked tab.
    navigateIn(context(), 0, { rootId: "media", segments: [] });
    expect(state().panels[0].tabs.map(folderOf)).toEqual([movies, { rootId: "media", segments: [] }]);
    await run("tab.goto1", "root.chooseLeft");
    expect(folderIn(state().panels[0].tabs[0]).location).toEqual(movies);
    expect(activeTab(state())).toMatchObject({ kindData: { location: null, cursor: "media" } });
  });

  it("says that a full panel takes no new tab for a folder, and answers so", async () => {
    const { run, state, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    await run("tab.toggleLock");
    const notes: unknown[] = [];
    const go = () =>
      navigateIn({ ...context(), noteTabMove: (note) => void notes.push(note) }, 0, {
        rootId: "media",
        segments: [],
      });
    while (state().panels[0].tabs.length < MAX_TABS_PER_PANEL) {
      expect(go()).toBe(true);
      await run("tab.toggleLock");
    }
    expect(notes).toEqual([]);
    expect(go()).toBe(false);
    expect(notes).toEqual([{ kind: "full", panel: 0 }]);
    expect(state().panels[0].tabs).toHaveLength(MAX_TABS_PER_PANEL);
  });

  it("says it also when a folder row is opened in a new tab", async () => {
    const { registry, run, state, context } = setup();
    await run("cursor.first");
    for (let count = 1; count < MAX_TABS_PER_PANEL; count += 1)
      context().dispatch({
        type: "openTab",
        panel: 0,
        id: `x${count}`,
        location: null,
        defaults: DEFAULT_TAB_DEFAULTS,
        background: true,
      });
    const notes: unknown[] = [];
    await registry.execute("entry.openInNewTab", {
      ...context(),
      noteTabMove: (note) => void notes.push(note),
    });
    expect(notes).toEqual([{ kind: "full", panel: 0 }]);
    expect(state().panels[0].tabs).toHaveLength(MAX_TABS_PER_PANEL);
  });
});

describe("the parent row", () => {
  const media: VfsPathDto = { rootId: "media", segments: [] };

  it("is first in a folder and in a root's own listing, and absent from the roots overview", () => {
    const { context } = setup();
    expect(
      context()
        .rowsOf(0)
        ?.map((row) => row.kind),
    ).toEqual(["root"]);
    context().dispatch({ type: "navigate", location: media });
    expect(
      context()
        .rowsOf(0)
        ?.map((row) => row.displayName),
    ).toEqual(["..", "Movies"]);
  });

  it("opens the parent with Enter: the folder we came from, and the roots overview from a root", async () => {
    const { run, state, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    await run("cursor.first", "entry.open");
    expect(activeTab(state())).toMatchObject({ kindData: { location: media, cursor: "Movies" } });
    await run("cursor.first", "entry.open");
    expect(activeTab(state())).toMatchObject({ kindData: { location: null, cursor: "media" } });
  });

  it("holds the cursor but never a mark: Insert, Shift ranges, Select all and Invert skip it", async () => {
    const { run, state, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    await run("cursor.first", "selection.toggleAndDown");
    expect(activeTab(state())).toMatchObject({ kindData: { selection: [], cursor: "a.mkv" } });
    await run("cursor.first", "selection.extendDown", "selection.extendDown");
    expect(activeTab(state())).toMatchObject({
      kindData: { selection: ["a.mkv", "b.mkv"], cursor: "b.mkv" },
    });
    await run("selection.extendUp", "selection.extendUp");
    expect(folderIn(activeTab(state())).cursor).toBe("..");
    await run("selection.all");
    expect(folderIn(activeTab(state())).selection).toEqual(["a.mkv", "b.mkv", "c.mkv", "d.mkv"]);
    await run("selection.clear", "selection.invert");
    expect(folderIn(activeTab(state())).selection).toEqual(["a.mkv", "b.mkv", "c.mkv", "d.mkv"]);
  });

  it("has no properties and does not open in a new tab or download", async () => {
    const { run, registry, context } = setup();
    context().dispatch({ type: "navigate", location: movies });
    await run("cursor.first");
    for (const id of ["selection.info", "entry.openInNewTab", "entry.download"]) {
      expect(registry.isEnabled(id, context())).toBe(false);
    }
    expect(registry.isEnabled("entry.open", context())).toBe(true);
    // Marked entries keep their properties with the cursor on the parent row.
    await run("selection.all");
    expect(registry.isEnabled("selection.info", context())).toBe(true);
  });
});

describe("parentOf", () => {
  it("leaves a mount for the folder holding the archive, cursor on the archive", () => {
    const inZip = {
      rootId: "media",
      mount: { source: { rootId: "media", segments: ["Docs", "a.zip"] }, providerId: "zip" },
      segments: [],
    };
    expect(parentOf(inZip)).toEqual({ location: { rootId: "media", segments: ["Docs"] }, cursor: "a.zip" });
    expect(parentOf(null)).toBeUndefined();
  });
});
