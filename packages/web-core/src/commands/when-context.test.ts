import type { EntryDto, VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { entryRows, nameCollator, rootRows, viewEntries, withParentRow } from "../listing/listing-view.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import { createWorkspace, DEFAULT_TAB_DEFAULTS, type WorkspaceState } from "../workspace/workspace-state.ts";
import { type WhenContextSource, whenContext, whenLookup } from "./when-context.ts";

const docs: VfsPathDto = { rootId: "media", segments: ["docs"] };
const archive: VfsPathDto = {
  rootId: "media",
  segments: [],
  mount: { source: { rootId: "media", segments: ["docs", "a.zip"] }, providerId: "archive-zip.zip" },
};

function entry(name: string, kind: EntryDto["kind"] = "file"): EntryDto {
  return {
    path: { ...docs, segments: ["docs", name] },
    displayName: name,
    kind,
    mtimeMs: 0,
    isHidden: false,
  };
}

const ENTRIES = [
  entry("a.zip"),
  entry("B.ZIP"),
  entry("notes.txt"),
  entry("README"),
  entry("sub", "directory"),
];

function setup(writable = (path: VfsPathDto) => path.rootId === "media" && path.mount === undefined) {
  let workspace: WorkspaceState = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  const dispatch = (action: Parameters<typeof workspaceReducer>[1]) => {
    workspace = workspaceReducer(workspace, action);
  };
  const source = (extra: Partial<WhenContextSource> = {}): WhenContextSource => ({
    workspace,
    dispatch,
    newTabId: () => "t",
    tabDefaults: DEFAULT_TAB_DEFAULTS,
    rowsOf: (panel) => {
      const location = workspace.panels[panel].tabs[0]?.location ?? null;
      if (location === null) return rootRows([]);
      const view = viewEntries(entryRows(ENTRIES), {
        sort: { key: "name", dir: "asc" },
        showHidden: false,
        collator: nameCollator("en"),
      });
      return withParentRow(view, location);
    },
    pageSize: 10,
    mountFile: async () => false,
    downloadFile: () => undefined,
    refresh: async () => true,
    editPath: () => undefined,
    showInfo: () => undefined,
    isWritable: writable,
    requestAction: () => undefined,
    ...extra,
  });
  return { source, dispatch };
}

describe("when context keys", () => {
  it("has no targets in the roots overview", () => {
    const { source } = setup();
    expect(whenContext(source())).toMatchObject({
      selectionCount: 0,
      targetCount: 0,
      targetKinds: [],
      allFiles: false,
      allFolders: false,
      targetExtensions: [],
      inFolder: false,
      inMount: false,
      rootWritable: false,
      folderWritable: false,
      layout: "dual",
      input: "fine",
      pointer: "fine",
      host: "server",
      canRevealInOs: false,
    });
  });

  it("takes the cursor row when nothing is marked, never the parent row", () => {
    const { source, dispatch } = setup();
    dispatch({ type: "navigate", location: docs });
    dispatch({ type: "setCursor", name: ".." });
    expect(whenContext(source())).toMatchObject({ targetCount: 0, inFolder: true, folderWritable: true });
    dispatch({ type: "setCursor", name: "a.zip" });
    expect(whenContext(source())).toMatchObject({
      selectionCount: 0,
      targetCount: 1,
      targetKinds: ["file"],
      allFiles: true,
      targetExtensions: [".zip"],
      fileExtensions: [".zip"],
    });
  });

  it("describes the marked entries: kinds, lower-case extensions, folders without one", () => {
    const { source, dispatch } = setup();
    dispatch({ type: "navigate", location: docs });
    dispatch({ type: "select", names: ["a.zip", "B.ZIP"], mode: "replace" });
    expect(whenContext(source())).toMatchObject({
      selectionCount: 2,
      targetCount: 2,
      allFiles: true,
      targetExtensions: [".zip"],
      selectionMode: true,
    });
    dispatch({ type: "select", names: ["notes.txt", "README", "sub"], mode: "add" });
    expect(whenContext(source())).toMatchObject({
      targetCount: 5,
      // In view order: folders first.
      targetKinds: ["directory", "file"],
      selectionKinds: ["directory", "file"],
      allFiles: false,
      allFolders: false,
      targetExtensions: ["", ".zip", ".txt"],
    });
    dispatch({ type: "select", names: ["sub"], mode: "replace" });
    expect(whenContext(source())).toMatchObject({ allFolders: true, targetExtensions: [""] });
  });

  it("acts on the cursor row alone with the menu scope `cursor`", () => {
    const { source, dispatch } = setup();
    dispatch({ type: "navigate", location: docs });
    dispatch({ type: "select", names: ["a.zip", "B.ZIP"], mode: "replace" });
    dispatch({ type: "setCursor", name: "notes.txt" });
    expect(whenContext(source({ menuScope: "cursor" }))).toMatchObject({
      selectionCount: 2,
      targetCount: 1,
      targetExtensions: [".txt"],
    });
  });

  it("knows a folder inside an archive: the root is writable, the folder is not", () => {
    const { source, dispatch } = setup();
    dispatch({ type: "navigate", location: archive });
    expect(whenContext(source())).toMatchObject({ inMount: true, rootWritable: true, folderWritable: false });
    const readOnly = setup(() => false);
    readOnly.dispatch({ type: "navigate", location: docs });
    expect(whenContext(readOnly.source())).toMatchObject({ rootWritable: false, folderWritable: false });
  });

  it("reads the tab's view state, the layout, the input and the platform", () => {
    const { source, dispatch } = setup();
    dispatch({ type: "navigate", location: docs });
    dispatch({ type: "setShowHidden", showHidden: true });
    dispatch({ type: "setSort", sort: { key: "size", dir: "desc" } });
    const values = whenContext(
      source({
        layout: "single",
        input: "coarse",
        platform: {
          host: "desktop",
          capabilities: { openWithSystem: true, revealInOs: true, dragOut: false, systemTrash: true },
        },
      }),
    );
    expect(values).toMatchObject({
      showHidden: true,
      sortKey: "size",
      sortDescending: true,
      viewMode: "details",
      tabLocked: false,
      layout: "single",
      input: "coarse",
      pointer: "coarse",
      host: "desktop",
      canOpenWithSystem: true,
      canRevealInOs: true,
      canDragOut: false,
      canUseSystemTrash: true,
    });
  });

  it("answers unknown keys with undefined", () => {
    const { source } = setup();
    const lookup = whenLookup(source());
    expect(lookup("selectionCount")).toBe(0);
    expect(lookup("fancy")).toBeUndefined();
    expect(lookup("toString")).toBeUndefined();
  });
});
