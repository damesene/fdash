// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useKeyedFocus } from "./keyed-focus.ts";

afterEach(cleanup);

function List() {
  const keyed = useKeyedFocus();
  return <div role="listbox" aria-label="Files" tabIndex={0} {...keyed.props} />;
}

describe("useKeyedFocus (m6-accessibility item 4)", () => {
  it("marks the element after a key, until a pointer press or the focus leaves", () => {
    render(<List />);
    const list = screen.getByRole("listbox", { name: "Files" });
    expect(list.hasAttribute("data-keyed")).toBe(false);
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(list.hasAttribute("data-keyed")).toBe(true);
    fireEvent.pointerDown(list);
    expect(list.hasAttribute("data-keyed")).toBe(false);
    fireEvent.keyDown(list, { key: "ArrowDown" });
    fireEvent.blur(list);
    expect(list.hasAttribute("data-keyed")).toBe(false);
  });
});
