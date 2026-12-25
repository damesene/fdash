import type { EntryDto } from "@fdash-app/contracts";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { folderIn } from "../testing/index.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  activeTab,
  createWorkspace,
  type EntryNameDto,
  type FolderData,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { entryRows } from "./listing-view.ts";
import {
  backEndsSelection,
  inSelectionMode,
  longPressRow,
  type TouchOutcome,
  tapRow,
  tapRowIcon,
} from "./touch-interaction.ts";

const folder = { rootId: "media", segments: ["Movies"] };
const NAMES = ["a", "b", "c", "d", "e", "f"];
const rows = entryRows(
  NAMES.map(
    (name): EntryDto => ({
      path: { ...folder, segments: [...folder.segments, name] },
      displayName: name,
      kind: "file",
      size: 1,
      mtimeMs: 0,
      isHidden: false,
    }),
  ),
);

function start(): WorkspaceState {
  return workspaceReducer(createWorkspace({ panels: ["l", "r"], tabs: ["l1", "r1"] }), {
    type: "navigate",
    location: folder,
  });
}

function apply(state: WorkspaceState, outcome: TouchOutcome): WorkspaceState {
  return outcome.actions.reduce(workspaceReducer, state);
}

const folderShown = (state: WorkspaceState): FolderData => folderIn(activeTab(state));
/** A tap on a row's icon (it toggles the item). */
const tap = (state: WorkspaceState, index: number) =>
  apply(state, tapRowIcon(folderShown(state), rows, index));
const press = (state: WorkspaceState, index: number) =>
  apply(state, longPressRow(folderShown(state), rows, index));

describe("touch selection", () => {
  it("opens on tap outside selection mode", () => {
    const outcome = tapRow(folderShown(start()), rows, 1);
    expect(outcome).toEqual({ intent: "open", actions: [{ type: "setCursor", name: "b" }] });
    expect(inSelectionMode(folderShown(apply(start(), outcome)))).toBe(false);
  });

  it("opens on a tap outside the icon, in selection mode too, keeping the selection", () => {
    const selecting = press(start(), 1);
    const outcome = tapRow(folderShown(selecting), rows, 3);
    expect(outcome).toEqual({ intent: "open", actions: [{ type: "setCursor", name: "d" }] });
    expect(folderShown(apply(selecting, outcome)).selection).toEqual(["b"]);
  });

  it("toggles on a tap on the icon, entering selection mode with nothing selected", () => {
    const first = tap(start(), 2);
    expect(folderShown(first).selection).toEqual(["c"]);
    expect(folderShown(first).cursor).toBe("c");
    expect(folderShown(tap(tap(first, 4), 2)).selection).toEqual(["e"]);
    expect(inSelectionMode(folderShown(tap(first, 2)))).toBe(false);
  });

  it("opens on a tap on an icon in the roots overview, which has no selection", () => {
    const overview = workspaceReducer(start(), { type: "navigate", location: null });
    expect(tapRowIcon(folderShown(overview), rows, 0).intent).toBe("open");
    expect(tapRowIcon(folderShown(start()), rows, 99)).toEqual({ intent: "none", actions: [] });
  });

  it("enters selection mode on long-press, then toggles on icon taps", () => {
    const selecting = press(start(), 1);
    expect(inSelectionMode(folderShown(selecting))).toBe(true);
    expect(folderShown(selecting).selection).toEqual(["b"]);
    const more = tap(selecting, 3);
    expect(folderShown(more).selection).toEqual(["b", "d"]);
    expect(folderShown(tap(more, 1)).selection).toEqual(["d"]);
  });

  it("selects the whole range to the last item touched on a long-press on another item", () => {
    const state = press(tap(press(start(), 0), 4), 2);
    expect(folderShown(state).selection).toEqual(["a", "e", "c", "d"]);
    expect(folderShown(press(press(start(), 4), 1)).selection).toEqual(["e", "b", "c", "d"]);
  });

  it("starts a drag on a long-press of a selected item", () => {
    const state = press(start(), 2);
    expect(longPressRow(folderShown(state), rows, 2)).toEqual({ intent: "drag", actions: [] });
  });

  it("leaves selection mode when the last item is toggled off or the selection is cleared", () => {
    expect(inSelectionMode(folderShown(tap(press(start(), 2), 2)))).toBe(false);
    const cleared = workspaceReducer(press(start(), 2), { type: "select", names: [], mode: "replace" });
    expect(inSelectionMode(folderShown(cleared))).toBe(false);
  });

  it("does nothing in the roots overview or outside the rows", () => {
    const overview = workspaceReducer(start(), { type: "navigate", location: null });
    expect(longPressRow(folderShown(overview), rows, 0)).toEqual({ intent: "none", actions: [] });
    expect(tapRow(folderShown(start()), rows, 99)).toEqual({ intent: "none", actions: [] });
  });

  it("a range long-press selects exactly the rows between the two items, plus what was selected", async () => {
    await fc.assert(
      fc.property(
        fc.nat({ max: NAMES.length - 1 }),
        fc.array(fc.nat({ max: NAMES.length - 1 }), { maxLength: 4 }),
        fc.nat({ max: NAMES.length - 1 }),
        (first, taps, last) => {
          let state = press(start(), first);
          for (const index of taps) state = tap(state, index);
          const before = folderShown(state);
          const anchor = NAMES.indexOf(before.cursor as string);
          const outcome = longPressRow(before, rows, last);
          const selected = (name: EntryNameDto) => before.selection.includes(name);
          if (!inSelectionMode(before)) {
            expect(folderShown(apply(state, outcome)).selection).toEqual([NAMES[last]]);
            return;
          }
          if (selected(NAMES[last] as string)) {
            expect(outcome.intent).toBe("drag");
            return;
          }
          const after = folderShown(apply(state, outcome)).selection;
          const between = NAMES.slice(Math.min(anchor, last), Math.max(anchor, last) + 1);
          expect(new Set(after)).toEqual(new Set([...before.selection, ...between]));
          expect(after.length).toBe(new Set(after).size);
        },
      ),
    );
  });
});

describe("backEndsSelection", () => {
  it("lets system back end selection mode in the single layout only", () => {
    const idle = folderShown(start());
    const selecting = { ...idle, selection: ["a"] };
    expect(backEndsSelection("single", selecting)).toBe(true);
    expect(backEndsSelection("single", idle)).toBe(false);
    expect(backEndsSelection("dual", selecting)).toBe(false);
  });
});
