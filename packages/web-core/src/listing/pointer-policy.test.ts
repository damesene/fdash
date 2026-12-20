import type { EntryDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { RIGHT_HOLD_MENU_MS } from "../gestures/gesture-constants.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  activeTab,
  createWorkspace,
  type TabState,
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
const tabOf = (state: WorkspaceState): TabState => activeTab(state);
const at = (index: number | null, button: number, time = 0, x = 10, y = 10): ListPointer => ({
  index,
  button,
  x,
  y,
  time,
});

/** Runs a right press on `from`, moves over `over` (one row per 20 px) and releases. */
function rightDrag(state: WorkspaceState, from: number, over: readonly number[]): WorkspaceState {
  let workspace = state;
  let pointer: PointerState = IDLE_POINTER;
  const down = pointerDown(
    "totalCommander",
    tabOf(workspace),
    rows,
    at(from, MOUSE_BUTTON.right, 0, 10, from * 20),
  );
  workspace = apply(workspace, actionsOf(down.intent));
  pointer = down.state;
  for (const index of over) {
    const step = pointerMove(
      pointer,
      tabOf(workspace),
      rows,
      at(index, MOUSE_BUTTON.right, 50, 10, index * 20),
    );
    workspace = apply(workspace, actionsOf(step.intent));
    pointer = step.state;
  }
  const last = over.at(-1) ?? from;
  const up = pointerUp("totalCommander", pointer, tabOf(workspace), rows, at(last, MOUSE_BUTTON.right, 100));
  return apply(workspace, actionsOf(up.intent));
}

describe("left click", () => {
  it("moves the cursor only in Total Commander mode, keeping the marks", () => {
    const marked = apply(start(), [{ type: "select", names: ["a"], mode: "replace" }]);
    const after = apply(
      marked,
      leftClick("totalCommander", tabOf(marked), rows, 3, { toggle: false, range: false }),
    );
    expect(tabOf(after)).toMatchObject({ cursor: "c", selection: ["a"] });
  });

  it("toggles with Ctrl and marks the range from the cursor with Shift in both modes", () => {
    for (const mode of ["totalCommander", "standard"] as const) {
      let state = apply(start(), [{ type: "setCursor", name: "a" }]);
      state = apply(state, leftClick(mode, tabOf(state), rows, 3, { toggle: false, range: true }));
      expect(tabOf(state).selection).toEqual(["a", "b", "c"]);
      state = apply(state, leftClick(mode, tabOf(state), rows, 2, { toggle: true, range: false }));
      expect(tabOf(state).selection).toEqual(["a", "c"]);
    }
  });

  it("selects the clicked row alone in Standard mode", () => {
    const marked = apply(start(), [{ type: "select", names: ["a", "b"], mode: "replace" }]);
    const after = apply(
      marked,
      leftClick("standard", tabOf(marked), rows, 4, { toggle: false, range: false }),
    );
    expect(tabOf(after)).toMatchObject({ cursor: "d", selection: ["d"] });
  });
});

describe("right button, Total Commander mode", () => {
  it("toggles the mark of the clicked row and moves the cursor there", () => {
    const once = rightDrag(start(), 2, []);
    expect(tabOf(once)).toMatchObject({ cursor: "b", selection: ["b"] });
    expect(tabOf(rightDrag(once, 2, [])).selection).toEqual([]);
  });

  it("paints marks over the rows dragged across, the first row deciding mark or unmark", () => {
    const painted = rightDrag(start(), 1, [2, 3]);
    expect(tabOf(painted)).toMatchObject({ cursor: "c", selection: ["a", "b", "c"] });
    // Starting on a marked row unmarks; skipped rows (a fast pointer) are painted too.
    const unpainted = rightDrag(painted, 3, [1]);
    expect(tabOf(unpainted).selection).toEqual([]);
  });

  it("opens the menu at the press after a still hold, on the selection when the row is marked", () => {
    const state = apply(start(), [{ type: "select", names: ["a", "b"], mode: "replace" }]);
    const down = pointerDown("totalCommander", tabOf(state), rows, at(2, MOUSE_BUTTON.right, 0, 40, 70));
    expect(holdTick(down.state, tabOf(state), rows, RIGHT_HOLD_MENU_MS - 1).intent).toBeNull();
    const held = holdTick(down.state, tabOf(state), rows, RIGHT_HOLD_MENU_MS);
    expect(held.intent).toEqual({ kind: "menu", actions: [], x: 40, y: 70, scope: "selection" });
    // Releasing afterwards neither toggles nor opens it again.
    const up = pointerUp("totalCommander", held.state, tabOf(state), rows, at(2, MOUSE_BUTTON.right, 900));
    expect(up.intent).toBeNull();
  });

  it("opens the menu on the row alone when the row is not marked but others are", () => {
    const state = apply(start(), [{ type: "select", names: ["a"], mode: "replace" }]);
    const down = pointerDown("totalCommander", tabOf(state), rows, at(3, MOUSE_BUTTON.right));
    const moved = apply(state, actionsOf(down.intent));
    expect(holdTick(down.state, tabOf(moved), rows, 600).intent).toMatchObject({
      kind: "menu",
      scope: "cursor",
    });
  });

  it("opens no menu once the pointer moved, and a late release still counts as a hold", () => {
    const state = start();
    const down = pointerDown("totalCommander", tabOf(state), rows, at(2, MOUSE_BUTTON.right, 0, 10, 10));
    const moved = pointerMove(down.state, tabOf(state), rows, at(2, MOUSE_BUTTON.right, 10, 30, 10));
    expect(holdTick(moved.state, tabOf(state), rows, 900).intent).toBeNull();
    const late = pointerUp("totalCommander", down.state, tabOf(state), rows, at(2, MOUSE_BUTTON.right, 700));
    expect(late.intent).toMatchObject({ kind: "menu" });
  });

  it("marks nothing in the roots overview", () => {
    const roots = createWorkspace({ panels: ["l", "r"], tabs: ["l1", "r1"] });
    const down = pointerDown("totalCommander", tabOf(roots), rows, at(1, MOUSE_BUTTON.right));
    const up = pointerUp("totalCommander", down.state, tabOf(roots), rows, at(1, MOUSE_BUTTON.right, 10));
    expect(up.intent).toBeNull();
  });
});

describe("right button, Standard mode", () => {
  it("selects an unmarked row alone and opens the menu at the release", () => {
    const state = apply(start(), [{ type: "select", names: ["a"], mode: "replace" }]);
    const down = pointerDown("standard", tabOf(state), rows, at(3, MOUSE_BUTTON.right));
    const selected = apply(state, actionsOf(down.intent));
    expect(tabOf(selected)).toMatchObject({ cursor: "c", selection: ["c"] });
    const up = pointerUp("standard", down.state, tabOf(selected), rows, at(3, MOUSE_BUTTON.right, 5, 20, 30));
    expect(up.intent).toEqual({ kind: "menu", actions: [], x: 20, y: 30, scope: "selection" });
  });

  it("keeps the selection when the row is in it", () => {
    const state = apply(start(), [{ type: "select", names: ["a", "b"], mode: "replace" }]);
    const down = pointerDown("standard", tabOf(state), rows, at(2, MOUSE_BUTTON.right));
    expect(tabOf(apply(state, actionsOf(down.intent))).selection).toEqual(["a", "b"]);
  });
});

describe("middle button", () => {
  it("opens a folder row in a new tab and ignores files", () => {
    const state = start();
    const folderUp = pointerUp(
      "totalCommander",
      IDLE_POINTER,
      tabOf(state),
      rows,
      at(0, MOUSE_BUTTON.middle),
    );
    expect(folderUp.intent).toEqual({ kind: "openInNewTab", actions: [{ type: "setCursor", name: "dir" }] });
    const fileUp = pointerUp("standard", IDLE_POINTER, tabOf(state), rows, at(1, MOUSE_BUTTON.middle));
    expect(fileUp.intent).toBeNull();
  });
});

describe("menu scope", () => {
  it("is the selection unless the row is unmarked while others are marked", () => {
    const state = apply(start(), [{ type: "select", names: ["a"], mode: "replace" }]);
    expect(menuScopeFor(tabOf(state), rows[1])).toBe("selection");
    expect(menuScopeFor(tabOf(state), rows[2])).toBe("cursor");
    expect(menuScopeFor(tabOf(start()), rows[2])).toBe("selection");
  });
});
