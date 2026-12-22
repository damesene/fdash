// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Pager } from "./pager.tsx";

afterEach(cleanup);

/** Claims a swipe from the left edge zone for the drawer, as a module may. */
const fromEdge = [({ fromLeftEdge }: { readonly fromLeftEdge: boolean }) => fromLeftEdge];

function pager(current: number, pulls: string[] = []) {
  return (
    <Pager
      count={6}
      current={current}
      keyOf={(index) => `page-${index}`}
      renderPage={(index) => <button type="button">Page {index}</button>}
      gestures={{ viewportWidth: () => 400, canSwipe: () => true }}
      onSnap={() => undefined}
      drawer={{
        move: (dx) => pulls.push(`move ${dx}`),
        end: (dx, velocity) => pulls.push(`end ${dx} ${velocity}`),
      }}
      drawerSwipes={fromEdge}
    />
  );
}

/** Puts a finger down at `x` on the page in view, moves it 60 px to the right and lifts it. */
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
    send("touchend", x + 60, 30);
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

  it("moves the drawer, not the pages, for a swipe to the right on the first page", () => {
    const pulls: string[] = [];
    render(pager(0, pulls));
    dragRight(screen.getByRole("button", { name: "Page 0" }), 100);
    expect(pulls[0]).toMatch(/^move /);
    expect(pulls.at(-1)).toMatch(/^end 60 /);
    expect(renderedPages()).toEqual(["Page 0", "Page 1"]);
  });

  it("moves the drawer for a swipe a module claims, and turns pages for any other", () => {
    const pulls: string[] = [];
    const { unmount } = render(pager(3, pulls));
    dragRight(screen.getByRole("button", { name: "Page 3" }), 5);
    expect(pulls.at(-1)).toMatch(/^end 60 /);
    unmount();
    const none: string[] = [];
    render(pager(3, none));
    dragRight(screen.getByRole("button", { name: "Page 3" }), 100);
    expect(none).toEqual([]);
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
