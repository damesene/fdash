import type { EntryDto, VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { entryRows, type Row, withParentRow } from "../listing/listing-view.ts";
import { folderIn } from "../testing/index.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type PanelIndex,
  type TabLocation,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { type DropContext, dropVerdict, uploadDropVerdict } from "./drop-verdict.ts";

const root: VfsPathDto = { rootId: "work", segments: [] };
const src: VfsPathDto = { rootId: "work", segments: ["src"] };
const dst: VfsPathDto = { rootId: "work", segments: ["dst"] };
const archive: VfsPathDto = { rootId: "ro", segments: [] };
const inZip: VfsPathDto = {
  rootId: "work",
  mount: { source: { rootId: "work", segments: ["src", "a.zip"] }, providerId: "zip" },
  segments: [],
};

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

/** `src` holds a folder `docs` (with `docs/deep`), a file and an archive; `dst` a folder `inbox`. */
const LISTINGS = new Map<string, readonly EntryDto[]>([
  [JSON.stringify(src), [entry(src, "docs", "directory"), entry(src, "a.txt"), entry(src, "a.zip")]],
  [JSON.stringify(dst), [entry(dst, "inbox", "directory"), entry(dst, "b.txt")]],
  [JSON.stringify(root), [entry(root, "src", "directory"), entry(root, "dst", "directory")]],
]);

/** The roots overview's only row: the writable root `work`. */
const ROOT_ROW: Row = {
  name: "work",
  displayName: "work",
  kind: "root",
  mtimeMs: 0,
  isHidden: false,
  path: root,
  readOnly: false,
};

function setup(left: TabLocation = src, right: TabLocation = dst): DropContext {
  let state: WorkspaceState = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  state = workspaceReducer(state, { type: "navigate", location: left });
  state = workspaceReducer(state, { type: "focusPanel", panel: 1 });
  state = workspaceReducer(state, { type: "navigate", location: right });
  state = workspaceReducer(state, {
    type: "openTab",
    panel: 1,
    id: "r2",
    location: archive,
    defaults: DEFAULT_TAB_DEFAULTS,
    background: true,
  });
  state = workspaceReducer(state, { type: "focusPanel", panel: 0 });
  const workspace = state;
  const rowsOf = (panel: PanelIndex): readonly Row[] | undefined => {
    const location = folderIn(workspace.panels[panel].tabs[0]).location ?? null;
    if (location === null) return [ROOT_ROW];
    const entries = location === null ? undefined : LISTINGS.get(JSON.stringify(location));
    return entries === undefined ? undefined : withParentRow(entryRows(entries), location);
  };
  return {
    workspace,
    rowsOf,
    isWritable: (path) => path.rootId === "work" && path.mount === undefined,
  };
}

const MOUSE = { pointer: "mouse", shift: false } as const;
const SHIFT = { pointer: "mouse", shift: true } as const;

const dragged = (...names: string[]) => ({
  from: src,
  paths: names.map((name) => ({ ...src, segments: [...src.segments, name] })),
});

describe("dropVerdict", () => {
  it("copies into a folder row of the same panel or the other one, and moves with Shift", () => {
    const context = setup();
    const docs = { kind: "row", panel: 0, name: "docs", index: 1 } as const;
    expect(dropVerdict(context, docs, dragged("a.txt"), MOUSE)).toEqual({
      allowed: true,
      targetDir: { ...src, segments: ["src", "docs"] },
      mode: "copy",
      canMove: true,
      highlight: docs,
    });
    expect(dropVerdict(context, docs, dragged("a.txt"), SHIFT)).toMatchObject({
      allowed: true,
      mode: "move",
    });
    const inbox = { kind: "row", panel: 1, name: "inbox", index: 1 } as const;
    expect(dropVerdict(context, inbox, dragged("a.txt"), MOUSE)).toMatchObject({
      allowed: true,
      targetDir: { ...dst, segments: ["dst", "inbox"] },
      highlight: inbox,
    });
  });

  it("goes into the parent through the parent row, and into the panel's folder elsewhere", () => {
    const context = setup();
    const parent = { kind: "row", panel: 0, name: "..", index: 0 } as const;
    expect(dropVerdict(context, parent, dragged("a.txt"), MOUSE)).toMatchObject({
      allowed: true,
      targetDir: root,
      highlight: parent,
    });
    // A file row of the other panel stands for its folder: the panel is highlighted.
    expect(
      dropVerdict(context, { kind: "row", panel: 1, name: "b.txt", index: 2 }, dragged("a.txt"), MOUSE),
    ).toMatchObject({
      allowed: true,
      targetDir: dst,
      highlight: { kind: "panel", panel: 1 },
    });
    expect(dropVerdict(context, { kind: "panel", panel: 1 }, dragged("a.txt"), SHIFT)).toMatchObject({
      allowed: true,
      targetDir: dst,
      mode: "move",
    });
  });

  it("refuses the folder the items are in, a dragged folder and its subfolders", () => {
    const context = setup();
    expect(dropVerdict(context, { kind: "panel", panel: 0 }, dragged("a.txt"), MOUSE)).toEqual({
      allowed: false,
      reason: "sameFolder",
    });
    // A file row in the same panel stands for the same folder.
    expect(
      dropVerdict(context, { kind: "row", panel: 0, name: "a.txt", index: 2 }, dragged("a.txt"), MOUSE),
    ).toMatchObject({
      allowed: false,
      reason: "sameFolder",
    });
    expect(
      dropVerdict(context, { kind: "row", panel: 0, name: "docs", index: 1 }, dragged("docs"), MOUSE),
    ).toEqual({
      allowed: false,
      reason: "intoItself",
    });
    const deep = setup({ ...src, segments: ["src", "docs", "deep"] });
    expect(dropVerdict(deep, { kind: "panel", panel: 0 }, dragged("docs"), MOUSE)).toEqual({
      allowed: false,
      reason: "intoItself",
    });
  });

  it("refuses read-only folders, no folder at all and moves out of a read-only folder", () => {
    const context = setup();
    expect(dropVerdict(context, { kind: "tab", tabId: "r2" }, dragged("a.txt"), MOUSE)).toEqual({
      allowed: false,
      reason: "readOnly",
    });
    expect(dropVerdict(context, { kind: "tab", tabId: "gone" }, dragged("a.txt"), MOUSE)).toEqual({
      allowed: false,
      reason: "noFolder",
    });
    const overview = setup(src, null);
    expect(dropVerdict(overview, { kind: "panel", panel: 1 }, dragged("a.txt"), MOUSE)).toEqual({
      allowed: false,
      reason: "noFolder",
    });
    // A root row of the overview is no drop target either (brief 11.5), though the root is writable.
    expect(
      dropVerdict(overview, { kind: "row", panel: 1, name: "work", index: 0 }, dragged("a.txt"), MOUSE),
    ).toEqual({
      allowed: false,
      reason: "noFolder",
    });
    const fromZip = { from: inZip, paths: [{ ...inZip, segments: ["x.txt"] }] };
    expect(dropVerdict(context, { kind: "panel", panel: 1 }, fromZip, MOUSE)).toMatchObject({
      allowed: true,
    });
    expect(dropVerdict(context, { kind: "panel", panel: 1 }, fromZip, SHIFT)).toEqual({
      allowed: false,
      reason: "cannotMove",
    });
  });

  it("counts Shift only for the mouse: a finger's drop is a copy that knows whether it may move", () => {
    const context = setup();
    const finger = { pointer: "touch", shift: true } as const;
    expect(dropVerdict(context, { kind: "panel", panel: 1 }, dragged("a.txt"), finger)).toMatchObject({
      allowed: true,
      mode: "copy",
      canMove: true,
    });
    const fromZip = { from: inZip, paths: [{ ...inZip, segments: ["x.txt"] }] };
    expect(dropVerdict(context, { kind: "panel", panel: 1 }, fromZip, finger)).toMatchObject({
      allowed: true,
      mode: "copy",
      canMove: false,
    });
  });

  it("goes to the row named when the pointer came, though a refresh moved it", () => {
    const context = setup();
    const moved = (panel: PanelIndex) => {
      const rows = context.rowsOf(panel) ?? [];
      return panel === 0 ? [rows[0], rows[2], rows[3], rows[1]].filter((row) => row !== undefined) : rows;
    };
    const refreshed = { ...context, rowsOf: moved };
    // The pointer came on `docs` at index 1; `a.txt` is there now, `docs` at index 3.
    const docs = { kind: "row", panel: 0, name: "docs", index: 1 } as const;
    expect(dropVerdict(refreshed, docs, dragged("a.txt"), MOUSE)).toEqual({
      allowed: true,
      targetDir: { ...src, segments: ["src", "docs"] },
      mode: "copy",
      canMove: true,
      highlight: { ...docs, index: 3 },
    });
    // A row gone meanwhile stands for the panel's folder.
    const gone = { kind: "row", panel: 1, name: "gone", index: 1 } as const;
    expect(dropVerdict(context, gone, dragged("a.txt"), MOUSE)).toMatchObject({
      allowed: true,
      targetDir: dst,
      highlight: { kind: "panel", panel: 1 },
    });
  });

  it("refuses the parent row of a root: its parent is the roots overview", () => {
    const context = setup(root);
    expect(
      dropVerdict(context, { kind: "row", panel: 0, name: "..", index: 0 }, dragged("a.txt"), MOUSE),
    ).toEqual({
      allowed: false,
      reason: "noFolder",
    });
  });
});

describe("uploadDropVerdict", () => {
  it("uploads into the folder a row, a panel or a tab stands for, the items' own folder too", () => {
    const context = setup();
    expect(uploadDropVerdict(context, { kind: "panel", panel: 0 })).toMatchObject({
      allowed: true,
      targetDir: src,
    });
    expect(uploadDropVerdict(context, { kind: "row", panel: 1, name: "inbox", index: 1 })).toMatchObject({
      allowed: true,
      targetDir: { ...dst, segments: ["dst", "inbox"] },
    });
    expect(uploadDropVerdict(context, { kind: "tab", tabId: "r1" })).toMatchObject({ targetDir: dst });
  });

  it("refuses the roots overview, its root rows included, and read-only folders", () => {
    expect(uploadDropVerdict(setup(src, null), { kind: "panel", panel: 1 })).toEqual({
      allowed: false,
      reason: "noFolder",
    });
    expect(uploadDropVerdict(setup(src, null), { kind: "row", panel: 1, name: "work", index: 0 })).toEqual({
      allowed: false,
      reason: "noFolder",
    });
    expect(uploadDropVerdict(setup(src, inZip), { kind: "panel", panel: 1 })).toEqual({
      allowed: false,
      reason: "readOnly",
    });
    expect(uploadDropVerdict(setup(), { kind: "tab", tabId: "r2" })).toEqual({
      allowed: false,
      reason: "readOnly",
    });
  });
});
