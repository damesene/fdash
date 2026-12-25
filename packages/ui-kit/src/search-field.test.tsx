// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchField } from "./search-field.tsx";

afterEach(cleanup);

function renderField(focusToken = 0) {
  const props = {
    label: "Filter",
    value: "ab",
    closeLabel: "Close filter",
    focusToken,
    onChange: vi.fn(),
    onClose: vi.fn(),
    onFocus: vi.fn(),
    onEnter: vi.fn(),
    onArrow: vi.fn(),
  };
  const view = render(<SearchField {...props} />);
  return { props, view };
}

describe("SearchField", () => {
  it("takes the focus with the caret at the end and reports edits", () => {
    const { props } = renderField();
    const field = screen.getByRole("searchbox", { name: "Filter" });
    expect(field.ownerDocument.activeElement).toBe(field);
    expect((field as HTMLInputElement).selectionStart).toBe(2);
    fireEvent.change(field, { target: { value: "abc" } });
    expect(props.onChange).toHaveBeenCalledWith("abc");
  });

  it("closes with Escape or its X and reports Enter, Up and Down, keeping those keys to itself", () => {
    const { props } = renderField();
    const field = screen.getByRole("searchbox", { name: "Filter" });
    const kept = fireEvent.keyDown(field, { key: "Escape" });
    expect(kept).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Close filter" }));
    expect(props.onClose).toHaveBeenCalledTimes(2);
    expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(false);
    expect(props.onEnter).toHaveBeenCalledTimes(1);
    expect(fireEvent.keyDown(field, { key: "ArrowDown" })).toBe(false);
    expect(fireEvent.keyDown(field, { key: "ArrowUp" })).toBe(false);
    expect(props.onArrow.mock.calls).toEqual([["down"], ["up"]]);
    // Other keys, * among them, are typed.
    expect(fireEvent.keyDown(field, { key: "*" })).toBe(true);
  });

  it("leaves every key to an input method while it composes", () => {
    const { props } = renderField();
    const field = screen.getByRole("searchbox", { name: "Filter" });
    for (const key of ["Enter", "ArrowDown", "ArrowUp", "Escape"]) {
      expect(fireEvent.keyDown(field, { key, isComposing: true })).toBe(true);
    }
    expect(props.onEnter).not.toHaveBeenCalled();
    expect(props.onArrow).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });
});
