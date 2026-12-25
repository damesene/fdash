// @vitest-environment happy-dom

import type { ListPointerEvent } from "@fdash-app/ui-kit";
import { activeTab, entryRows, type MouseSelection, RIGHT_HOLD_MENU_MS, type Row } from "@fdash-app/web-core";
import { folderIn } from "@fdash-app/web-core/testing";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { fakePlatform } from "../test-support/fake-platform.ts";
import { useListEvents } from "./use-list-events.ts";

afterEach(cleanup);

const folder = { rootId: "work", segments: ["src"] };
const rows: readonly Row[] = entryRows(
  ["a.txt", "b.txt", "c.txt"].map((name) => ({
    path: { ...folder, segments: [...folder.segments, name] },
    displayName: name,
    kind: "file" as const,
    size: 1,
    mtimeMs: 0,
    isHidden: false,
  })),
);

function setup(mouseSelection: MouseSelection = "totalCommander") {
  const store = new WorkspaceStore();
  store.dispatch({ type: "navigate", location: folder });
  const run: string[] = [];
  const menus: string[] = [];
  const vibrations: number[] = [];
  const { platform } = fakePlatform({ vibrate: (ms) => void vibrations.push(ms) });
  const { result } = renderHook(() =>
    useListEvents({
      store,
      platform,
      rowsRef: { current: [rows, []] },
      pageSizes: { current: [20, 20] },
      run: (commandId) => void run.push(commandId),
      downloadFile: () => undefined,
      mouse: { selection: mouseSelection, rightButton: "marks" },
      menus: {
        openFileMenu: (anchor, scope) => {
          const { x, y } = anchor.getBoundingClientRect();
          menus.push(`menu ${x},${y} ${scope}`);
        },
        listElement: () => () => undefined,
      },
    }),
  );
  const selection = () => folderIn(activeTab(store.getState())).selection;
  const cursor = () => folderIn(activeTab(store.getState())).cursor;
  return { store, run, vibrations, result, selection, cursor, menus };
}

const touchTap = { toggle: false, range: false, pointer: "touch" as const, icon: false };
const iconTap = { ...touchTap, icon: true };

describe("useListEvents", () => {
  it("selects the row a finger is held on, and vibrates once on entering selection mode", () => {
    const { result, selection, vibrations } = setup();
    result.current.listEvents(0).onRowPress?.(1);
    result.current.longPress();
    expect(selection()).toEqual(["b.txt"]);
    expect(vibrations).toHaveLength(1);
  });

  it("never acts on the last row pressed after a press on blank space (W-1)", () => {
    const { result, selection } = setup();
    result.current.listEvents(0).onRowPress?.(2);
    result.current.listEvents(0).onRowPress?.(null);
    result.current.longPress();
    expect(selection()).toEqual([]);
    expect(result.current.pressed.current).toEqual({ panel: 0, index: null });
  });

  it("ignores the click that follows a long-press, and a later tap acts again", () => {
    const { result, selection, run } = setup();
    const events = result.current.listEvents(0);
    events.onRowPress?.(0);
    result.current.longPress();
    events.onRowClick(0, touchTap);
    expect(selection()).toEqual(["a.txt"]);
    // A new press and a tap on the icon toggles.
    events.onRowPress?.(1);
    events.onRowClick(1, iconTap);
    expect(selection()).toEqual(["a.txt", "b.txt"]);
    expect(run).toEqual([]);
  });

  it("a tap on the icon selects with nothing selected, and vibrates on entering selection mode", () => {
    const { result, selection, run, vibrations } = setup();
    const events = result.current.listEvents(0);
    events.onRowPress?.(0);
    events.onRowClick(0, iconTap);
    expect(selection()).toEqual(["a.txt"]);
    expect(vibrations).toEqual([20]);
    events.onRowPress?.(0);
    events.onRowClick(0, iconTap);
    expect(selection()).toEqual([]);
    expect(run).toEqual([]);
  });

  it("a tap on the rest of a row opens it, also while items are selected (owner decision 2026-12-20)", () => {
    const { result, selection, run } = setup();
    const events = result.current.listEvents(0);
    events.onRowPress?.(0);
    events.onRowClick(0, iconTap);
    events.onRowPress?.(1);
    events.onRowClick(1, touchTap);
    expect(run).toEqual(["entry.open"]);
    expect(selection()).toEqual(["a.txt"]);
  });

  it("opens the row tapped outside selection mode", () => {
    const { result, run } = setup();
    result.current.listEvents(0).onRowPress?.(2);
    result.current.listEvents(0).onRowClick(2, touchTap);
    expect(run).toEqual(["entry.open"]);
  });
});

const mouseClick = { toggle: false, range: false, pointer: "mouse" as const, icon: false };
const right = (phase: ListPointerEvent["phase"], index: number | null, time = 0): ListPointerEvent => ({
  phase,
  index,
  button: phase === "move" ? -1 : 2,
  ctrl: false,
  x: 30,
  y: 40 + (index ?? 0) * 28,
  time,
});

describe("useListEvents with a mouse", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("moves the cursor only on a left click in Total Commander mode", () => {
    const { result, selection, cursor } = setup();
    result.current.listEvents(0).onRowClick(1, { ...mouseClick, toggle: true });
    result.current.listEvents(0).onRowClick(2, mouseClick);
    expect(selection()).toEqual(["b.txt"]);
    expect(cursor()).toBe("c.txt");
  });

  it("toggles with a right click and paints marks with a right drag", () => {
    const { result, selection } = setup();
    const onPointer = result.current.listEvents(0).onListPointer;
    onPointer?.(right("down", 0));
    onPointer?.(right("up", 0, 50));
    expect(selection()).toEqual(["a.txt"]);
    onPointer?.(right("down", 1));
    onPointer?.(right("move", 2, 20));
    onPointer?.(right("up", 2, 60));
    expect(selection()).toEqual(["a.txt", "b.txt", "c.txt"]);
  });

  it("opens the file menu at the pointer when the right button is held", () => {
    vi.useFakeTimers();
    const { result, selection, menus } = setup();
    const onPointer = result.current.listEvents(0).onListPointer;
    onPointer?.(right("down", 1));
    vi.advanceTimersByTime(RIGHT_HOLD_MENU_MS);
    expect(menus).toEqual(["menu 30,68 selection"]);
    onPointer?.(right("up", 1, RIGHT_HOLD_MENU_MS + 100));
    expect(selection()).toEqual([]);
  });

  it("opens the menu at once on a right click in Standard mode", () => {
    const { result, selection, menus } = setup("standard");
    const onPointer = result.current.listEvents(0).onListPointer;
    onPointer?.(right("down", 2));
    onPointer?.(right("up", 2, 10));
    expect(selection()).toEqual(["c.txt"]);
    expect(menus).toEqual(["menu 30,96 selection"]);
  });
});
