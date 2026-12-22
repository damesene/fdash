// @vitest-environment happy-dom
import { edgeScrollStep } from "@fdash-app/ui-kit";
import { cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type EdgeScrollProbe, useEdgeScroll } from "./use-edge-scroll.ts";

/** A list showing y 100 to 500 of the viewport, whose scrollTop the hook moves. */
function list() {
  render(<div role="listbox" aria-label="Files" />);
  const element = screen.getByRole("listbox", { name: "Files" });
  let top = 1000;
  Object.defineProperty(element, "scrollTop", {
    get: () => top,
    set: (value: number) => {
      top = value;
    },
  });
  element.getBoundingClientRect = () => new DOMRect(0, 100, 300, 400);
  return element;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("useEdgeScroll", () => {
  it("scrolls the list while the finger rests near an edge, and reports each step", () => {
    const element = list();
    let probe: EdgeScrollProbe | null = { list: element, x: 150, y: 495 };
    const scrolled = vi.fn();
    const { rerender, unmount } = renderHook(({ active }) => useEdgeScroll(active, () => probe, scrolled), {
      initialProps: { active: true },
    });
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
    expect(element.scrollTop).toBeGreaterThan(1000);
    expect(scrolled).toHaveBeenCalledTimes(2);
    // Near the top edge it scrolls up.
    probe = { list: element, x: 150, y: 100 };
    const before = element.scrollTop;
    vi.advanceTimersToNextFrame();
    expect(element.scrollTop).toBe(before + edgeScrollStep(100, 100, 500));
    // In the middle, or above the list (the tab strip), nothing moves.
    probe = { list: element, x: 150, y: 300 };
    vi.advanceTimersToNextFrame();
    probe = { list: element, x: 150, y: 40 };
    vi.advanceTimersToNextFrame();
    expect(element.scrollTop).toBe(before + edgeScrollStep(100, 100, 500));
    // Inactive: no more frames.
    probe = { list: element, x: 150, y: 495 };
    rerender({ active: false });
    vi.advanceTimersToNextFrame();
    expect(element.scrollTop).toBe(before + edgeScrollStep(100, 100, 500));
    unmount();
  });
});
