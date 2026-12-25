import type { EntryDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import {
  HOLD_INDICATOR_DELAY_MS,
  MOUSE_HOLD_SLOP_PX,
  RIGHT_HOLD_MENU_MS,
} from "../gestures/gesture-constants.ts";
import { folderIn } from "../testing/index.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import { activeTab, createWorkspace } from "../workspace/workspace-state.ts";
import { holdIndicator, holdPending } from "./hold-indicator.ts";
import { entryRows } from "./listing-view.ts";
import {
  holdTick,
  IDLE_POINTER,
  type ListPointer,
  MOUSE_BUTTON,
  type MouseSelection,
  type MouseSettings,
  pointerDown,
  pointerMove,
  pointerUp,
} from "./pointer-policy.ts";

const folder = { rootId: "media", segments: ["Movies"] };
const entry = (name: string): EntryDto => ({
  path: { ...folder, segments: [...folder.segments, name] },
  displayName: name,
  kind: "file",
  size: 1,
  mtimeMs: 0,
  isHidden: false,
});
const rows = entryRows([entry("a"), entry("b"), entry("c")]);
const shown = folderIn(
  activeTab(
    workspaceReducer(createWorkspace({ panels: ["l", "r"], tabs: ["l1", "r1"] }), {
      type: "navigate",
      location: folder,
    }),
  ),
);
const PRESS = 1000;
const right = (index: number | null, time: number, x = 40, y = 60): ListPointer => ({
  index,
  button: MOUSE_BUTTON.right,
  ctrl: false,
  x,
  y,
  time,
});
const TOTAL_COMMANDER: MouseSettings = { selection: "totalCommander", rightButton: "marks" };
const press = (selection: MouseSelection = "totalCommander") =>
  pointerDown({ ...TOTAL_COMMANDER, selection }, shown, rows, right(1, PRESS)).state;

describe("the ring at the pointer while the right button is held", () => {
  it("shows only after the delay, at the press, filling from empty to full until the menu opens", () => {
    const held = press();
    expect(holdPending(held)).toBe(true);
    expect(holdIndicator(held, PRESS + HOLD_INDICATOR_DELAY_MS - 1)).toBeNull();
    expect(holdIndicator(held, PRESS + HOLD_INDICATOR_DELAY_MS)).toEqual({
      x: 40,
      y: 60,
      progress: 0,
      remainingMs: RIGHT_HOLD_MENU_MS - HOLD_INDICATOR_DELAY_MS,
    });
    const halfway = PRESS + (HOLD_INDICATOR_DELAY_MS + RIGHT_HOLD_MENU_MS) / 2;
    expect(holdIndicator(held, halfway)?.progress).toBeCloseTo(0.5);
    expect(holdIndicator(held, PRESS + RIGHT_HOLD_MENU_MS)).toBeNull();
  });

  it("goes when the hold opens the menu", () => {
    const opened = holdTick(press(), shown, rows, PRESS + RIGHT_HOLD_MENU_MS);
    expect(opened.intent?.kind).toBe("menu");
    expect(holdPending(opened.state)).toBe(false);
    expect(holdIndicator(opened.state, PRESS + HOLD_INDICATOR_DELAY_MS)).toBeNull();
  });

  it("goes on an early release, which toggles the mark as before", () => {
    const released = pointerUp("totalCommander", press(), shown, rows, right(1, PRESS + 100));
    expect(released.intent?.actions[0]).toMatchObject({ type: "select", mode: "toggle" });
    expect(holdPending(released.state)).toBe(false);
    expect(holdIndicator(released.state, PRESS + 200)).toBeNull();
  });

  it("goes when the pointer moves beyond the slop (a right drag paints marks), and stays within it", () => {
    const still = pointerMove(press(), shown, rows, right(1, PRESS + 200, 40 + MOUSE_HOLD_SLOP_PX, 60));
    expect(holdIndicator(still.state, PRESS + 200)).not.toBeNull();
    const dragged = pointerMove(still.state, shown, rows, right(2, PRESS + 250, 40, 60 + 30));
    expect(dragged.intent?.actions[0]).toMatchObject({ type: "select", mode: "add" });
    expect(holdPending(dragged.state)).toBe(false);
    expect(holdIndicator(dragged.state, PRESS + 300)).toBeNull();
  });

  it("never shows without a held right button or in the Standard mode (the menu opens on the release)", () => {
    expect(holdIndicator(IDLE_POINTER, PRESS + 200)).toBeNull();
    expect(holdIndicator(press("standard"), PRESS + 200)).toBeNull();
    const left = pointerDown(TOTAL_COMMANDER, shown, rows, {
      ...right(1, PRESS),
      button: MOUSE_BUTTON.left,
    });
    expect(holdIndicator(left.state, PRESS + 200)).toBeNull();
  });
});
