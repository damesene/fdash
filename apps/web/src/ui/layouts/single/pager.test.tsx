// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Pager } from "./pager.tsx";

afterEach(cleanup);

function pager(current: number) {
  return (
    <Pager
      count={6}
      current={current}
      keyOf={(index) => `page-${index}`}
      renderPage={(index) => <button type="button">Page {index}</button>}
      gestures={{ viewportWidth: () => 400, canSwipe: () => true }}
      onSnap={() => undefined}
    />
  );
}

/** Puts a finger down at `x` on the page in view and moves it 60 px to the right (no lift). */
function dragRight(element: Element, x: number) {
  const send = (type: string, at: number, time: number) => {
    // The touches bubble from the page to the pager, which tracks them.
    const event = new Event(type, { bubbles: true });
    Object.defineProperty(event, "touches", { value: [{ clientX: at, clientY: 200 }] });
    Object.defineProperty(event, "timeStamp", { value: time });
    element.dispatchEvent(event);
  };
  act(() => {
    send("touchstart", x, 0);
    send("touchmove", x + 30, 10);
    send("touchmove", x + 60, 20);
  });
}

const renderedPages = () =>
  screen.getAllByRole("button", { hidden: true }).map((button) => button.textContent);

describe("Pager", () => {
  it("renders only the page in view and its neighbours (brief 11.7 item 1)", () => {
    render(pager(2));
    const rendered = screen.getAllByRole("button", { hidden: true }).map((button) => button.textContent);
    expect(rendered).toEqual(["Page 1", "Page 2", "Page 3"]);
  });

  it("draws the first page left of the page in view during a swipe from the left edge", () => {
    render(pager(3));
    dragRight(screen.getByRole("button", { name: "Page 3" }), 5);
    expect(renderedPages()).toEqual(["Page 0", "Page 3", "Page 4"]);
  });

  it("keeps the previous tab left of the page in view during a swipe from inside the screen", () => {
    render(pager(3));
    dragRight(screen.getByRole("button", { name: "Page 3" }), 100);
    expect(renderedPages()).toEqual(["Page 2", "Page 3", "Page 4"]);
  });

  it("keeps the neighbours out of reach: hidden from assistive technology and inert", () => {
    const { rerender } = render(pager(0));
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Page 0"]);
    // Rendered, but out of reach until shown.
    expect(screen.getByRole("button", { name: "Page 1", hidden: true })).toBeTruthy();
    rerender(pager(1));
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Page 1"]);
  });
});
