// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LongList } from "./long-list.tsx";

let report: (entries: readonly object[]) => void = () => undefined;
let observed: Element[] = [];

beforeEach(() => {
  observed = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: readonly object[]) => void) {
        report = callback;
      }
      observe = (element: Element) => void observed.push(element);
      disconnect = () => undefined;
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The browser says which blocks are near the visible part. */
const near = (...blocks: number[]) =>
  act(() => report(observed.map((target, block) => ({ target, isIntersecting: blocks.includes(block) }))));
const places = () =>
  screen.getAllByRole("listitem").map((item) => Number(item.getAttribute("aria-posinset")));
const show = (count = 120) =>
  render(
    <LongList label="Steps" count={count} renderItem={(index) => <input aria-label={`Step ${index}`} />} />,
  );

describe("LongList", () => {
  it("draws the blocks near the visible part and always the last one", () => {
    show();
    expect(observed).toHaveLength(3);
    const all = Array.from({ length: 120 }, (_, at) => at + 1);
    expect(places()).toEqual([...all.slice(0, 50), ...all.slice(100)]);
    near(1);
    expect(places()).toEqual(all.slice(50));
    expect(screen.getByRole("list", { name: "Steps" })).toBeDefined();
  });

  it("moves the focus to the same control of the next item with the arrow keys, also into the next block", () => {
    render(
      <LongList
        label="Steps"
        count={120}
        renderItem={(index) => (
          <>
            <input type="checkbox" aria-label={`Step ${index}`} />
            {index === 50 ? null : <button type="button">{`More ${index}`}</button>}
          </>
        )}
      />,
    );
    const list = () => screen.getByRole("list");
    const focus = () =>
      list().ownerDocument.activeElement?.getAttribute("aria-label") ??
      list().ownerDocument.activeElement?.textContent;
    const press = (key: string) => fireEvent.keyDown(list().ownerDocument.activeElement ?? list(), { key });
    act(() => screen.getByRole("button", { name: "More 48" }).focus());
    press("ArrowDown");
    expect(focus()).toBe("More 49");
    press("ArrowDown");
    // Its only control.
    expect(focus()).toBe("Step 50");
    press("ArrowUp");
    press("ArrowUp");
    expect(focus()).toBe("Step 48");
    act(() => screen.getByRole("button", { name: "More 119" }).focus());
    press("ArrowDown");
    expect(focus()).toBe("More 119");
  });

  it("keeps the block with the focus and those beside it wherever the list is scrolled", () => {
    show(300);
    near(2);
    const field = screen.getByLabelText("Step 149");
    // At once, without the browser saying so: Tab may be faster.
    act(() => field.focus());
    const beside = Array.from({ length: 150 }, (_, at) => at + 51);
    const last = Array.from({ length: 50 }, (_, at) => at + 251);
    expect(places()).toEqual([...beside, ...last]);
    near(5);
    expect(field.ownerDocument.activeElement).toBe(field);
    expect(places()).toEqual([...beside, ...last]);
    act(() => field.blur());
    near(5);
    expect(places()).toEqual(last);
  });
});
