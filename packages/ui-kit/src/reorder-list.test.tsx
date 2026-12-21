// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EDGE_SCROLL_MAX_STEP_PX, EDGE_SCROLL_ZONE_PX, edgeScrollStep } from "./edge-scroll.ts";
import { ReorderList, type ReorderListItem } from "./reorder-list.tsx";

// Component tests find elements by role and accessible name only (docs/testing.md).

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ITEMS: readonly ReorderListItem[] = [
  { id: "a", label: "Refresh", icon: "refresh" },
  { id: "b", label: "New folder", icon: "newFolder" },
  { id: "c", label: "Sort", icon: "sort" },
];

function List({ moves, divider = 2 }: { readonly moves: string[]; readonly divider?: number }) {
  const [items, setItems] = useState(ITEMS);
  return (
    <ReorderList
      label="Browsing"
      items={items}
      moveUpLabel={(item) => `Move ${item} up`}
      moveDownLabel={(item) => `Move ${item} down`}
      divider={{ index: divider, above: "Shown as icons ↑", below: "In More ↓" }}
      onMove={(from, to) => {
        moves.push(`${from}>${to}`);
        setItems((current) => {
          const next = current.filter((_, index) => index !== from);
          const item = current[from];
          return item === undefined ? current : [...next.slice(0, to), item, ...next.slice(to)];
        });
      }}
    />
  );
}

/** The rows' names in order, with "---" where the marker line is (before the first row it precedes). */
function withMarker(list: HTMLElement): (string | null)[] {
  const separator = within(list).getByRole("separator");
  const names: (string | null)[] = [];
  let marked = false;
  for (const row of within(list).getAllByRole("listitem")) {
    if (!marked && row.compareDocumentPosition(separator) & Node.DOCUMENT_POSITION_PRECEDING) {
      names.push("---");
      marked = true;
    }
    names.push(row.getAttribute("aria-label"));
  }
  return marked ? names : [...names, "---"];
}

const names = () =>
  within(screen.getByRole("list", { name: "Browsing" }))
    .getAllByRole("listitem")
    .map((item) => item.getAttribute("aria-label"));

describe("ReorderList", () => {
  it("moves items with Move up and Move down, disabled at the ends, and keeps the focus on the moved item", () => {
    const moves: string[] = [];
    render(<List moves={moves} />);
    expect(screen.getByRole("button", { name: "Move Refresh up" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Move Sort down" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Move Refresh down" }));
    expect(names()).toEqual(["New folder", "Refresh", "Sort"]);
    const down = screen.getByRole("button", { name: "Move Refresh down" });
    expect(down.ownerDocument.activeElement).toBe(down);
    fireEvent.click(screen.getByRole("button", { name: "Move Refresh down" }));
    expect(names()).toEqual(["New folder", "Sort", "Refresh"]);
    // At the end Move down is disabled: the focus goes to Move up of the same item.
    const up = screen.getByRole("button", { name: "Move Refresh up" });
    expect(up.ownerDocument.activeElement).toBe(up);
    expect(moves).toEqual(["0>1", "1>2"]);
  });

  it("draws the marker line before the item at its index, or after the last", () => {
    const { rerender } = render(<List moves={[]} divider={2} />);
    const list = screen.getByRole("list", { name: "Browsing" });
    expect(within(list).getByRole("separator", { name: "Shown as icons ↑ In More ↓" })).toBeTruthy();
    expect(withMarker(list)).toEqual(["Refresh", "New folder", "---", "Sort"]);
    rerender(<List moves={[]} divider={3} />);
    expect(withMarker(list)).toEqual(["Refresh", "New folder", "Sort", "---"]);
  });

  it("moves an item dragged by its grip to where the pointer is released", () => {
    const moves: string[] = [];
    render(<List moves={moves} />);
    const rows = within(screen.getByRole("list", { name: "Browsing" })).getAllByRole("listitem");
    // Rows 40 px tall from the top of the page; the grip is hidden from assistive technology
    // (Move up and Move down are the accessible way), so it is found by its data-testid.
    for (const [index, row] of rows.entries())
      vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, index * 40, 300, 40));
    const grip = within(rows[0] ?? screen.getByRole("list")).getByTestId("reorder-grip");
    grip.setPointerCapture = () => undefined;
    fireEvent.pointerDown(grip, { button: 0, pointerId: 1, clientY: 20 });
    fireEvent.pointerMove(grip, { pointerId: 1, clientY: 105 });
    fireEvent.pointerUp(grip, { pointerId: 1, clientY: 105 });
    expect(moves).toEqual(["0>2"]);
    expect(names()).toEqual(["New folder", "Sort", "Refresh"]);
  });

  it("changes nothing when a drag is cancelled or ends where it started", () => {
    const moves: string[] = [];
    render(<List moves={moves} />);
    const row = within(screen.getByRole("list", { name: "Browsing" })).getAllByRole("listitem")[1];
    const grip = within(row ?? screen.getByRole("list")).getByTestId("reorder-grip");
    grip.setPointerCapture = () => undefined;
    fireEvent.pointerDown(grip, { button: 0, pointerId: 1, clientY: 60 });
    fireEvent.pointerCancel(grip, { pointerId: 1 });
    fireEvent.pointerDown(grip, { button: 0, pointerId: 1, clientY: 60 });
    fireEvent.pointerUp(grip, { pointerId: 1, clientY: 60 });
    expect(moves).toEqual([]);
  });

  it("scrolls its container while a row is held near the bottom edge, so it reaches rows off screen (M4-12)", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    try {
      const moves: string[] = [];
      render(
        <section aria-label="Dialog body" style={{ overflowY: "auto" }}>
          <List moves={moves} />
        </section>,
      );
      // The container shows 60 px of the 120 px tall list (three rows of 40 px).
      const scroller = screen.getByRole("region", { name: "Dialog body" });
      let scrollTop = 0;
      Object.defineProperty(scroller, "scrollTop", {
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = Math.max(0, Math.min(60, value));
        },
      });
      Object.defineProperty(scroller, "scrollHeight", { value: 120 });
      Object.defineProperty(scroller, "clientHeight", { value: 60 });
      vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 60));
      const rows = within(screen.getByRole("list", { name: "Browsing" })).getAllByRole("listitem");
      for (const [index, row] of rows.entries())
        vi.spyOn(row, "getBoundingClientRect").mockImplementation(
          () => new DOMRect(0, index * 40 - scrollTop, 300, 40),
        );
      const grip = within(rows[0] ?? screen.getByRole("list")).getByTestId("reorder-grip");
      grip.setPointerCapture = () => undefined;
      fireEvent.pointerDown(grip, { button: 0, pointerId: 1, clientY: 20 });
      fireEvent.pointerMove(grip, { pointerId: 1, clientY: 58 });
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(scrollTop).toBe(60);
      fireEvent.pointerUp(grip, { pointerId: 1, clientY: 58 });
      expect(moves).toEqual(["0>2"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("edgeScrollStep", () => {
  it("scrolls faster towards an edge, up near the top and down near the bottom, never in the middle", () => {
    expect(edgeScrollStep(300, 0, 600)).toBe(0);
    expect(edgeScrollStep(EDGE_SCROLL_ZONE_PX + 1, 0, 600)).toBe(0);
    expect(edgeScrollStep(EDGE_SCROLL_ZONE_PX / 2, 0, 600)).toBe(-EDGE_SCROLL_MAX_STEP_PX / 2);
    expect(edgeScrollStep(-50, 0, 600)).toBe(-EDGE_SCROLL_MAX_STEP_PX);
    expect(edgeScrollStep(600 - EDGE_SCROLL_ZONE_PX / 2, 0, 600)).toBe(EDGE_SCROLL_MAX_STEP_PX / 2);
    expect(edgeScrollStep(700, 0, 600)).toBe(EDGE_SCROLL_MAX_STEP_PX);
    // A short container keeps a middle: the zones take at most a quarter of it each.
    expect(edgeScrollStep(30, 0, 60)).toBe(0);
  });
});

describe("removable items", () => {
  it("has a Remove button only on removable items, which reports the item's index", () => {
    const removed: number[] = [];
    render(
      <ReorderList
        label="Browsing"
        items={[
          ITEMS[0] as ReorderListItem,
          { id: "plugin.x", label: "Unpack here", icon: "command", removable: true },
        ]}
        moveUpLabel={(item) => `Move ${item} up`}
        moveDownLabel={(item) => `Move ${item} down`}
        remove={{ label: (item) => `Remove ${item}`, onRemove: (index) => removed.push(index) }}
        onMove={() => undefined}
      />,
    );
    expect(screen.queryByRole("button", { name: "Remove Refresh" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove Unpack here" }));
    expect(removed).toEqual([1]);
  });
});
