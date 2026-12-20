import type { VfsPathDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import type { Row } from "../listing/listing-view.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type TabState,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { canStartDrag, dragPayload, dropTargetLocation, isDropTarget } from "./drag-drop.ts";

const src: VfsPathDto = { rootId: "work", segments: ["src"] };
const dst: VfsPathDto = { rootId: "work", segments: ["dst"] };

const row = (name: string): Row => ({
  name,
  displayName: name,
  kind: "file",
  mtimeMs: 0,
  isHidden: false,
  path: { rootId: "work", segments: ["src", name] },
  readOnly: false,
});
const rows = ["a.txt", "b.txt", "c.txt"].map(row);

function workspace(selection: readonly string[] = []): WorkspaceState {
  let state = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  state = workspaceReducer(state, { type: "navigate", location: src });
  state = workspaceReducer(state, { type: "select", names: [...selection], mode: "replace" });
  state = workspaceReducer(state, {
    type: "openTab",
    panel: 1,
    id: "r2",
    location: dst,
    defaults: DEFAULT_TAB_DEFAULTS,
  });
  return workspaceReducer(state, { type: "focusPanel", panel: 0 });
}
const left = (selection: readonly string[] = []): TabState => activeTab(workspace(selection), 0);

describe("canStartDrag", () => {
  it("never starts from a press outside every row", () => {
    expect(canStartDrag(left(["a.txt"]), rows, null, "mouse")).toBe(false);
    expect(canStartDrag(left(["a.txt"]), rows, null, "touch")).toBe(false);
    expect(canStartDrag(left(), rows, 7, "mouse")).toBe(false);
  });

  it("lets a mouse drag any entry, a finger only a selected one", () => {
    expect(canStartDrag(left(), rows, 1, "mouse")).toBe(true);
    expect(canStartDrag(left(), rows, 1, "touch")).toBe(false);
    expect(canStartDrag(left(["a.txt"]), rows, 1, "touch")).toBe(false);
    expect(canStartDrag(left(["a.txt", "b.txt"]), rows, 1, "touch")).toBe(true);
  });

  it("never drags from the roots overview", () => {
    const roots = activeTab(createWorkspace({ panels: ["l", "r"], tabs: ["a", "b"] }));
    expect(canStartDrag(roots, [{ ...row("work"), kind: "root" }], 0, "mouse")).toBe(false);
  });
});

describe("dragPayload", () => {
  it("carries the selection when the pressed row is in it", () => {
    expect(dragPayload(left(["c.txt", "a.txt"]), rows, 2)).toEqual({
      from: src,
      items: [
        { path: rows[0]?.path, displayName: "a.txt" },
        { path: rows[2]?.path, displayName: "c.txt" },
      ],
      single: null,
    });
  });

  it("carries only the pressed row when it is outside the selection", () => {
    expect(dragPayload(left(["a.txt"]), rows, 1)).toEqual({
      from: src,
      items: [{ path: rows[1]?.path, displayName: "b.txt" }],
      single: "b.txt",
    });
  });

  it("carries nothing without a pressed row", () => {
    expect(dragPayload(left(["a.txt"]), rows, null)).toBeNull();
  });
});

describe("dropTargetLocation", () => {
  it("drops into a tab's folder or a panel's active tab", () => {
    expect(dropTargetLocation(workspace(), { kind: "tab", tabId: "r2" }, src)).toEqual(dst);
    expect(dropTargetLocation(workspace(), { kind: "panel", panel: 1 }, src)).toEqual(dst);
  });

  it("does nothing where the items came from, on the roots overview or a closed tab", () => {
    expect(dropTargetLocation(workspace(), { kind: "panel", panel: 0 }, src)).toBeNull();
    expect(dropTargetLocation(workspace(), { kind: "tab", tabId: "l1" }, src)).toBeNull();
    expect(dropTargetLocation(workspace(), { kind: "tab", tabId: "r1" }, src)).toBeNull();
    expect(dropTargetLocation(workspace(), { kind: "tab", tabId: "gone" }, src)).toBeNull();
  });
});

describe("isDropTarget", () => {
  it("accepts tab and panel targets only", () => {
    expect(isDropTarget({ kind: "tab", tabId: "x" })).toBe(true);
    expect(isDropTarget({ kind: "panel", panel: 1 })).toBe(true);
    expect(isDropTarget({ kind: "panel", panel: 2 })).toBe(false);
    expect(isDropTarget({ kind: "tab" })).toBe(false);
    expect(isDropTarget(null)).toBe(false);
    expect(isDropTarget("tab")).toBe(false);
  });
});
