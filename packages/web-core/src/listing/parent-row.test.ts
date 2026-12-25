import type { EntryDto, VfsPathDto } from "@fdash-app/contracts";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { canStartDrag, dragPayload } from "../targets/drag-drop.ts";
import { folderIn } from "../testing/index.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  activeTab,
  createWorkspace,
  type FolderData,
  type WorkspaceAction,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { entryIcon } from "./file-type.ts";
import { clickRow } from "./interaction.ts";
import {
  cursorIndex,
  cursorRow,
  entryRows,
  itemCount,
  moveCursor,
  nameCollator,
  rangeNames,
  selectionSummary,
  viewEntries,
  withParentRow,
} from "./listing-view.ts";
import { narrowView } from "./narrowing.ts";
import { leftClick, MOUSE_BUTTON, pointerDown, pointerMove, pointerUp } from "./pointer-policy.ts";
import { selectionInfo } from "./selection-info.ts";
import { longPressRow, tapRowIcon } from "./touch-interaction.ts";

const collator = nameCollator("en");
const folder: VfsPathDto = { rootId: "media", segments: ["Movies"] };

function entry(name: string, overrides: Partial<EntryDto> = {}): EntryDto {
  return {
    path: { ...folder, segments: [...folder.segments, name] },
    displayName: name,
    kind: "file",
    size: 10,
    mtimeMs: 0,
    isHidden: name.startsWith("."),
    ...overrides,
  };
}

const ENTRIES = [
  entry("b.mkv", { size: 500, mtimeMs: 2 }),
  entry("a.txt", { size: 5, mtimeMs: 3 }),
  entry("Zeta", { kind: "directory", size: undefined }),
  entry(".hidden"),
];

const view = (
  entries: readonly EntryDto[] = ENTRIES,
  sort: { key: "name" | "ext" | "size" | "mtime"; dir: "asc" | "desc" } = { key: "name", dir: "asc" },
  showHidden = false,
) => withParentRow(viewEntries(entryRows(entries), { sort, showHidden, collator }), folder);

const names = (rows: readonly { displayName: string }[]) => rows.map((row) => row.displayName);

function start(): WorkspaceState {
  return workspaceReducer(createWorkspace({ panels: ["l", "r"], tabs: ["l1", "r1"] }), {
    type: "navigate",
    location: folder,
  });
}

const apply = (state: WorkspaceState, actions: readonly WorkspaceAction[]) =>
  actions.reduce(workspaceReducer, state);

const folderShown = (state: WorkspaceState): FolderData => folderIn(activeTab(state));

describe("the parent row", () => {
  it("is first for every sort key and direction, hidden entries shown or not", async () => {
    const sortArb = fc.record({
      key: fc.constantFrom("name", "ext", "size", "mtime"),
      dir: fc.constantFrom("asc", "desc"),
    });
    await fc.assert(
      fc.property(sortArb, fc.boolean(), (sort, showHidden) => {
        const rows = view(ENTRIES, sort, showHidden);
        expect(rows[0]).toMatchObject({ kind: "parent", displayName: "..", name: ".." });
        expect(rows.filter((row) => row.kind === "parent")).toHaveLength(1);
      }),
    );
  });

  it("is in a root's own listing and a mount's root, not in the roots overview", () => {
    const root: VfsPathDto = { rootId: "media", segments: [] };
    const mount: VfsPathDto = {
      rootId: "media",
      mount: { source: { rootId: "media", segments: ["a.zip"] }, providerId: "zip" },
      segments: [],
    };
    expect(names(withParentRow([], root))).toEqual([".."]);
    expect(withParentRow([], mount)[0]?.path).toEqual(mount);
    expect(withParentRow([], null)).toEqual([]);
  });

  it("is not counted, sized or summarised as an item", () => {
    const rows = view();
    expect(itemCount(rows)).toBe(3);
    expect(itemCount(view([]))).toBe(0);
    expect(selectionSummary(rows, ["..", "b.mkv"])).toEqual({ count: 1, bytes: 500 });
    expect(entryIcon(rows[0] ?? fail())).toBe("parent");
  });

  it("is not where a folder opens its cursor, unless the folder is empty", () => {
    expect(cursorIndex(view(), null)).toBe(1);
    expect(cursorRow(view(), "gone")?.displayName).toBe("Zeta");
    expect(cursorIndex(view([]), null)).toBe(0);
    expect(cursorIndex([], null)).toBe(-1);
    expect(cursorIndex(view(), "..")).toBe(0);
  });

  it("holds the cursor: Home and moves up reach it, End the last entry", () => {
    const rows = view();
    expect(moveCursor(rows, null, { to: "first" })).toBe("..");
    expect(moveCursor(rows, "Zeta", { by: -1 })).toBe("..");
    expect(moveCursor(rows, null, { by: -10 })).toBe("..");
    expect(moveCursor(rows, "..", { to: "last" })).toBe("b.mkv");
    expect(moveCursor(rows, "..", { by: 1 })).toBe("Zeta");
  });

  it("is left out of ranges and the properties, and a narrowed view keeps it", () => {
    const rows = view();
    expect(rangeNames(rows, "..", "a.txt")).toEqual(["Zeta", "a.txt"]);
    expect(rangeNames(rows, "..", "..")).toEqual([]);
    const nothing = narrowView(rows, { keeps: () => false, serverFilter: "x" });
    expect(nothing.map((row) => row.name)).toEqual([".."]);
    const folder = folderShown(apply(start(), [{ type: "setCursor", name: ".." }]));
    expect(selectionInfo(folder, rows)).toEqual({ kind: "none" });
  });

  it("is never marked, whatever selects it", () => {
    const rows = view();
    const state = start();
    expect(
      folderShown(apply(state, [{ type: "select", names: ["..", "Zeta"], mode: "add" }])).selection,
    ).toEqual(["Zeta"]);
    expect(folderShown(apply(state, [{ type: "select", names: [".."], mode: "toggle" }])).selection).toEqual(
      [],
    );
    // Ctrl+click and Shift+click (Explorer).
    expect(
      folderShown(apply(state, clickRow(folderShown(state), rows, 0, { toggle: true, range: false })))
        .selection,
    ).toEqual([]);
    const shift = clickRow(folderShown(apply(state, [{ type: "setCursor", name: "a.txt" }])), rows, 0, {
      toggle: false,
      range: true,
    });
    expect(folderShown(apply(state, shift)).selection).toEqual(["Zeta", "a.txt"]);
    // A plain click in Total Commander mode moves the cursor only.
    expect(leftClick("totalCommander", folderShown(state), rows, 0, { toggle: false, range: false })).toEqual(
      [{ type: "setCursor", name: ".." }],
    );
  });

  it("is not marked by a right click or a right drag painting over it", () => {
    const rows = view();
    const state = start();
    const press = { index: 0, button: MOUSE_BUTTON.right, ctrl: false, x: 5, y: 5, time: 0 };
    const down = pointerDown(
      { selection: "totalCommander", rightButton: "marks" },
      folderShown(state),
      rows,
      press,
    );
    const up = pointerUp("totalCommander", down.state, folderShown(state), rows, { ...press, time: 10 });
    if (up.intent?.kind !== "actions") throw new Error("expected actions");
    expect(folderShown(apply(state, up.intent.actions)).selection).toEqual([]);
    const moved = pointerMove(down.state, folderShown(state), rows, { ...press, index: 2, y: 60, time: 5 });
    if (moved.intent?.kind !== "actions") throw new Error("expected actions");
    expect(folderShown(apply(state, moved.intent.actions)).selection).toEqual(["Zeta", "a.txt"]);
    const standard = pointerDown(
      { selection: "standard", rightButton: "marks" },
      folderShown(state),
      rows,
      press,
    );
    if (standard.intent?.kind !== "actions") throw new Error("expected actions");
    expect(folderShown(apply(state, standard.intent.actions)).selection).toEqual([]);
  });

  it("opens on a tap on its icon and ignores a long-press (phone)", () => {
    const rows = view();
    const state = start();
    expect(tapRowIcon(folderShown(state), rows, 0)).toEqual({
      intent: "open",
      actions: [{ type: "setCursor", name: ".." }],
    });
    expect(longPressRow(folderShown(state), rows, 0)).toEqual({ intent: "none", actions: [] });
    const selecting = apply(state, [{ type: "select", names: ["a.txt"], mode: "replace" }]);
    expect(longPressRow(folderShown(selecting), rows, 0).intent).toBe("none");
  });

  it("cannot be dragged", () => {
    const rows = view();
    const state = start();
    expect(canStartDrag(folderShown(state), rows, 0, "mouse")).toBe(false);
    expect(dragPayload(folderShown(state), rows, 0)).toBeNull();
    expect(canStartDrag(folderShown(state), rows, 1, "mouse")).toBe(true);
  });
});

function fail(): never {
  throw new Error("missing row");
}
