import type { EntryDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { folderIn } from "../testing/index.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import { activeTab, createWorkspace, type WorkspaceState } from "../workspace/workspace-state.ts";
import { entryRows } from "./listing-view.ts";
import { selectionInfo } from "./selection-info.ts";

const folder = { rootId: "media", segments: ["Music"] };
const entry = (displayName: string, kind: EntryDto["kind"], extra: Partial<EntryDto> = {}): EntryDto => ({
  path: { ...folder, segments: [...folder.segments, displayName] },
  displayName,
  kind,
  mtimeMs: 1000,
  isHidden: false,
  ...extra,
});
const rows = entryRows([
  entry("Album", "directory", { childCount: 12 }),
  entry("a.mp3", "file", { size: 300 }),
  entry("b.txt", "file", { size: 20 }),
]);

function state(selection: readonly string[], cursor: string | null = null): WorkspaceState {
  let workspace = workspaceReducer(createWorkspace({ panels: ["l", "r"], tabs: ["l1", "r1"] }), {
    type: "navigate",
    location: folder,
  });
  workspace = workspaceReducer(workspace, { type: "select", names: selection, mode: "replace" });
  return workspaceReducer(workspace, { type: "setCursor", name: cursor });
}

describe("selectionInfo", () => {
  it("describes the one selected item, or the cursor item without a selection", () => {
    expect(selectionInfo(folderIn(activeTab(state(["a.mp3"]))), rows)).toEqual({
      kind: "one",
      item: {
        name: "a.mp3",
        path: { rootId: "media", segments: ["Music", "a.mp3"] },
        kind: "file",
        type: "file",
        size: 300,
        mtimeMs: 1000,
      },
    });
    const album = selectionInfo(folderIn(activeTab(state([], "Album"))), rows);
    expect(album).toMatchObject({ kind: "one", item: { name: "Album", type: "folder", childCount: 12 } });
    expect(album.kind === "one" ? album.item.size : "none").toBeUndefined();
  });

  it("sums the files of several items; folders count but add no size", () => {
    expect(selectionInfo(folderIn(activeTab(state(["Album", "a.mp3", "b.txt"]))), rows)).toEqual({
      kind: "many",
      count: 3,
      files: 2,
      folders: 1,
      bytes: 320,
      folder,
    });
  });

  it("describes the cursor item alone with the scope cursor", () => {
    const folder = folderIn(activeTab(state(["a.mp3", "b.txt"], "Album")));
    expect(selectionInfo(folder, rows, "cursor")).toMatchObject({ kind: "one", item: { name: "Album" } });
  });

  it("has nothing to describe in an empty folder", () => {
    expect(selectionInfo(folderIn(activeTab(state([]))), [])).toEqual({ kind: "none" });
  });
});
