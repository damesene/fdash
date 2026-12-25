import type { EntryDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { RIGHT_HOLD_MENU_MS } from "../gestures/gesture-constants.ts";
import { folderIn } from "../testing/index.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  activeTab,
  createWorkspace,
  type FolderData,
  type WorkspaceAction,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { entryRows } from "./listing-view.ts";
import {
  holdTick,
  IDLE_POINTER,
  type ListPointer,
  leftClick,
  MOUSE_BUTTON,
  type MouseSettings,
  menuScopeFor,
  type PointerIntent,
  type PointerState,
  pointerDown,
  pointerMove,
  pointerUp,
} from "./pointer-policy.ts";

const folder = { rootId: "media", segments: ["Movies"] };
const entry = (name: string, kind: EntryDto["kind"] = "file"): EntryDto => ({
  path: { ...folder, segments: [...folder.segments, name] },
  displayName: name,
  kind,
  size: 1,
  mtimeMs: 0,
  isHidden: false,
});
const rows = entryRows([entry("dir", "directory"), entry("a"), entry("b"), entry("c"), entry("d")]);

function start(): WorkspaceState {
  return workspaceReducer(createWorkspace({ panels: ["l", "r"], tabs: ["l1", "r1"] }), {
    type: "navigate",
    location: folder,
  });
}

const apply = (state: WorkspaceState, list: readonly WorkspaceAction[]) =>
  list.reduce(workspaceReducer, state);
const actionsOf = (intent: PointerIntent | null) => intent?.actions ?? [];
const folderShown = (state: WorkspaceState): FolderData => folderIn(activeTab(state));
const at = (index: number | null, button: number, time = 0, x = 10, y = 10, ctrl = false): ListPointer => ({
  index,
  button,
  ctrl,
  x,
  y,
  time,
});
const TOTAL_COMMANDER: MouseSettings = { selection: "totalCommander", rightButton: "marks" };
const REVERSED: MouseSettings = { selection: "totalCommander", rightButton: "menu" };
const STANDARD: MouseSettings = { selection: "standard", rightButton: "marks" };

/** Runs a right press on `from`, moves over `over` (one row per 20 px) and releases. */
function rightDrag(state: WorkspaceState, from: number, over: readonly number[]): WorkspaceState {
  let workspace = state;
  let pointer: PointerState = IDLE_POINTER;
  const down = pointerDown(
    TOTAL_COMMANDER,
    folderShown(workspace),
    rows,
    at(from, MOUSE_BUTTON.right, 0, 10, from * 20),
  );
  workspace = apply(workspace, actionsOf(down.intent));
  pointer = down.state;
  for (const index of over) {
    const step = pointerMove(
      pointer,
      folderShown(workspace),
      rows,
      at(index, MOUSE_BUTTON.right, 50, 10, index * 20),
    );
    workspace = apply(workspace, actionsOf(step.intent));
    pointer = step.state;
  }
  const last = over.at(-1) ?? from;
  const up = pointerUp(
    "totalCommander",
    pointer,
    folderShown(workspace),
    rows,
    at(last, MOUSE_BUTTON.right, 100),
  );
  return apply(workspace, actionsOf(up.intent));
}

describe("left click", () => {
  it("moves the cursor only in Total Commander mode, keeping the marks", () => {
    const marked = apply(start(), [{ type: "select", names: ["a"], mode: "replace" }]);
    const after = apply(
      marked,
      leftClick("totalCommander", folderShown(marked), rows, 3, { toggle: false, range: false }),
    );
    expect(folderShown(after)).toMatchObject({ cursor: "c", selection: ["a"] });
  });

  it("toggles with Ctrl and marks the range from the cursor with Shift in both modes", () => {
    for (const mode of ["totalCommander", "standard"] as const) {
      let state = apply(start(), [{ type: "setCursor", name: "a" }]);
      state = apply(state, leftClick(mode, folderShown(state), rows, 3, { toggle: false, range: true }));
      expect(folderShown(state).selection).toEqual(["a", "b", "c"]);
      state = apply(state, leftClick(mode, folderShown(state), rows, 2, { toggle: true, range: false }));
      expect(folderShown(state).selection).toEqual(["a", "c"]);
    }
  });

  it("selects the clicked row alone in Standard mode", () => {
    const marked = apply(start(), [{ type: "select", names: ["a", "b"], mode: "replace" }]);
    const after = apply(
      marked,
      leftClick("standard", folderShown(marked), rows, 4, { toggle: false, range: false }),
    );
    expect(folderShown(after)).toMatchObject({ cursor: "d", selection: ["d"] });
  });
});

describe("right button, Total Commander mode", () => {
  it("toggles the mark of the clicked row and moves the cursor there", () => {
    const once = rightDrag(start(), 2, []);
    expect(folderShown(once)).toMatchObject({ cursor: "b", selection: ["b"] });
    expect(folderShown(rightDrag(once, 2, [])).selection).toEqual([]);
  });

  it("paints marks over the rows dragged across, the first row deciding mark or unmark", () => {
    const painted = rightDrag(start(), 1, [2, 3]);
    expect(folderShown(painted)).toMatchObject({ cursor: "c", selection: ["a", "b", "c"] });
    // Starting on a marked row unmarks; skipped rows (a fast pointer) are painted too.
    const unpainted = rightDrag(painted, 3, [1]);
    expect(folderShown(unpainted).selection).toEqual([]);
  });

  it("opens the menu at the press after a still hold, on the selection when the row is marked", () => {
    const state = apply(start(), [{ type: "select", names: ["a", "b"], mode: "replace" }]);
    const down = pointerDown(TOTAL_COMMANDER, folderShown(state), rows, at(2, MOUSE_BUTTON.right, 0, 40, 70));
    expect(holdTick(down.state, folderShown(state), rows, RIGHT_HOLD_MENU_MS - 1).intent).toBeNull();
    const held = holdTick(down.state, folderShown(state), rows, RIGHT_HOLD_MENU_MS);
    expect(held.intent).toEqual({ kind: "menu", actions: [], x: 40, y: 70, scope: "selection" });
    // Releasing afterwards neither toggles nor opens it again.
    const up = pointerUp(
      "totalCommander",
      held.state,
      folderShown(state),
      rows,
      at(2, MOUSE_BUTTON.right, 900),
    );
    expect(up.intent).toBeNull();
  });

  it("opens the menu on the row alone when the row is not marked but others are", () => {
    const state = apply(start(), [{ type: "select", names: ["a"], mode: "replace" }]);
    const down = pointerDown(TOTAL_COMMANDER, folderShown(state), rows, at(3, MOUSE_BUTTON.right));
    const moved = apply(state, actionsOf(down.intent));
    expect(holdTick(down.state, folderShown(moved), rows, 600).intent).toMatchObject({
      kind: "menu",
      scope: "cursor",
    });
  });

  it("opens no menu once the pointer moved, and a late release still counts as a hold", () => {
    const state = start();
    const down = pointerDown(TOTAL_COMMANDER, folderShown(state), rows, at(2, MOUSE_BUTTON.right, 0, 10, 10));
    const moved = pointerMove(down.state, folderShown(state), rows, at(2, MOUSE_BUTTON.right, 10, 30, 10));
    expect(holdTick(moved.state, folderShown(state), rows, 900).intent).toBeNull();
    const late = pointerUp(
      "totalCommander",
      down.state,
      folderShown(state),
      rows,
      at(2, MOUSE_BUTTON.right, 700),
    );
    expect(late.intent).toMatchObject({ kind: "menu" });
  });

  it("marks nothing in the roots overview", () => {
    const roots = createWorkspace({ panels: ["l", "r"], tabs: ["l1", "r1"] });
    const down = pointerDown(TOTAL_COMMANDER, folderShown(roots), rows, at(1, MOUSE_BUTTON.right));
    const up = pointerUp(
      "totalCommander",
      down.state,
      folderShown(roots),
      rows,
      at(1, MOUSE_BUTTON.right, 10),
    );
    expect(up.intent).toBeNull();
  });
});

describe("right button, Standard mode", () => {
  it("selects an unmarked row alone and opens the menu at the release", () => {
    const state = apply(start(), [{ type: "select", names: ["a"], mode: "replace" }]);
    const down = pointerDown(STANDARD, folderShown(state), rows, at(3, MOUSE_BUTTON.right));
    const selected = apply(state, actionsOf(down.intent));
    expect(folderShown(selected)).toMatchObject({ cursor: "c", selection: ["c"] });
    const up = pointerUp(
      "standard",
      down.state,
      folderShown(selected),
      rows,
      at(3, MOUSE_BUTTON.right, 5, 20, 30),
    );
    expect(up.intent).toEqual({ kind: "menu", actions: [], x: 20, y: 30, scope: "selection" });
  });

  it("keeps the selection when the row is in it", () => {
    const state = apply(start(), [{ type: "select", names: ["a", "b"], mode: "replace" }]);
    const down = pointerDown(STANDARD, folderShown(state), rows, at(2, MOUSE_BUTTON.right));
    expect(folderShown(apply(state, actionsOf(down.intent))).selection).toEqual(["a", "b"]);
  });
});

describe("right button setting (Total Commander mode, owner decision 2026-12-21)", () => {
  const ctrlRight = (index: number, time = 0, x = 30, y = 40) =>
    at(index, MOUSE_BUTTON.right, time, x, y, true);

  it("marks: Ctrl+right press opens the menu at once at the pointer, marking nothing", () => {
    const state = start();
    const down = pointerDown(TOTAL_COMMANDER, folderShown(state), rows, ctrlRight(2));
    expect(down.intent).toEqual({
      kind: "menu",
      actions: [{ type: "setCursor", name: "b" }],
      x: 30,
      y: 40,
      scope: "selection",
    });
    // No held press is left: moving paints nothing, the release neither toggles nor opens again.
    expect(down.state).toEqual(IDLE_POINTER);
    expect(pointerMove(down.state, folderShown(state), rows, ctrlRight(4, 5, 30, 90)).intent).toBeNull();
    expect(
      pointerUp("totalCommander", down.state, folderShown(state), rows, ctrlRight(2, 10)).intent,
    ).toBeNull();
    expect(folderShown(apply(state, actionsOf(down.intent)))).toMatchObject({ cursor: "b", selection: [] });
  });

  it("marks: the menu of a Ctrl+right press acts on the selection, or on an unmarked row alone", () => {
    const state = apply(start(), [{ type: "select", names: ["a", "b"], mode: "replace" }]);
    expect(pointerDown(TOTAL_COMMANDER, folderShown(state), rows, ctrlRight(2)).intent).toMatchObject({
      kind: "menu",
      scope: "selection",
    });
    const other = pointerDown(TOTAL_COMMANDER, folderShown(state), rows, ctrlRight(4));
    expect(other.intent).toMatchObject({ kind: "menu", scope: "cursor" });
    expect(folderShown(apply(state, actionsOf(other.intent)))).toMatchObject({
      cursor: "d",
      selection: ["a", "b"],
    });
  });

  it("marks: a plain right press still marks (the default)", () => {
    const state = start();
    const down = pointerDown(TOTAL_COMMANDER, folderShown(state), rows, at(2, MOUSE_BUTTON.right));
    const up = pointerUp(
      "totalCommander",
      down.state,
      folderShown(state),
      rows,
      at(2, MOUSE_BUTTON.right, 10),
    );
    expect(folderShown(apply(state, actionsOf(up.intent))).selection).toEqual(["b"]);
  });

  it("menu: a plain right press opens the menu at once, marking nothing", () => {
    const state = apply(start(), [{ type: "select", names: ["a"], mode: "replace" }]);
    const down = pointerDown(REVERSED, folderShown(state), rows, at(3, MOUSE_BUTTON.right, 0, 25, 35));
    expect(down.intent).toEqual({
      kind: "menu",
      actions: [{ type: "setCursor", name: "c" }],
      x: 25,
      y: 35,
      scope: "cursor",
    });
    expect(
      pointerUp("totalCommander", down.state, folderShown(state), rows, at(3, MOUSE_BUTTON.right, 10)).intent,
    ).toBeNull();
  });

  it("menu: Ctrl+right press marks as a plain right press does by default, painting across rows", () => {
    const state = start();
    const down = pointerDown(REVERSED, folderShown(state), rows, ctrlRight(1, 0, 10, 20));
    expect(down.intent).toEqual({ kind: "actions", actions: [{ type: "setCursor", name: "a" }] });
    const up = pointerUp("totalCommander", down.state, folderShown(state), rows, ctrlRight(1, 10, 10, 20));
    expect(folderShown(apply(state, actionsOf(up.intent))).selection).toEqual(["a"]);
    // Painting: the press state carries the drag whether Ctrl is still held or not.
    let workspace = apply(state, actionsOf(down.intent));
    const moved = pointerMove(down.state, folderShown(workspace), rows, at(3, MOUSE_BUTTON.right, 5, 10, 60));
    workspace = apply(workspace, actionsOf(moved.intent));
    expect(folderShown(workspace).selection).toEqual(["a", "b", "c"]);
    // A still hold opens the menu as before.
    expect(holdTick(down.state, folderShown(state), rows, RIGHT_HOLD_MENU_MS).intent).toMatchObject({
      kind: "menu",
    });
  });

  it("does not change the Standard mode, whatever the setting and Ctrl", () => {
    const state = start();
    for (const rightButton of ["marks", "menu"] as const) {
      for (const ctrl of [false, true]) {
        const down = pointerDown({ selection: "standard", rightButton }, folderShown(state), rows, {
          ...at(2, MOUSE_BUTTON.right),
          ctrl,
        });
        expect(down.intent).toEqual({
          kind: "actions",
          actions: [
            { type: "select", names: ["b"], mode: "replace" },
            { type: "setCursor", name: "b" },
          ],
        });
      }
    }
  });
});

describe("middle button", () => {
  it("opens a folder row in a new tab and ignores files", () => {
    const state = start();
    const folderUp = pointerUp(
      "totalCommander",
      IDLE_POINTER,
      folderShown(state),
      rows,
      at(0, MOUSE_BUTTON.middle),
    );
    expect(folderUp.intent).toEqual({ kind: "openInNewTab", actions: [{ type: "setCursor", name: "dir" }] });
    const fileUp = pointerUp("standard", IDLE_POINTER, folderShown(state), rows, at(1, MOUSE_BUTTON.middle));
    expect(fileUp.intent).toBeNull();
  });
});

describe("menu scope", () => {
  it("is the selection unless the row is unmarked while others are marked", () => {
    const state = apply(start(), [{ type: "select", names: ["a"], mode: "replace" }]);
    expect(menuScopeFor(folderShown(state), rows[1])).toBe("selection");
    expect(menuScopeFor(folderShown(state), rows[2])).toBe("cursor");
    expect(menuScopeFor(folderShown(start()), rows[2])).toBe("selection");
  });
});
