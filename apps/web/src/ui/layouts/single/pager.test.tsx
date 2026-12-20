// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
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
      gestures={{ viewportWidth: () => 400 }}
      onSnap={() => undefined}
    />
  );
}

describe("Pager", () => {
  it("renders only the page in view and its neighbours (brief 11.7 item 1)", () => {
    render(pager(2));
    const rendered = screen.getAllByRole("button", { hidden: true }).map((button) => button.textContent);
    expect(rendered).toEqual(["Page 1", "Page 2", "Page 3"]);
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
