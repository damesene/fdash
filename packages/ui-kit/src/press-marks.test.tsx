// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "./button.tsx";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

function renderButtons() {
  render(
    <UiRoot input="coarse" theme="light">
      <Button>
        <span role="img" aria-label="Copy icon" />
        Copy
      </Button>
      <Button disabled>Delete</Button>
    </UiRoot>,
  );
  return {
    copy: screen.getByRole("button", { name: "Copy icon Copy" }),
    del: screen.getByRole("button", { name: "Delete" }),
  };
}

describe("press marks", () => {
  it("marks the pressed button, also when the press starts on its content, until the pointer is lifted", () => {
    const { copy } = renderButtons();
    fireEvent.pointerDown(screen.getByRole("img", { name: "Copy icon" }));
    expect(copy.hasAttribute("data-pressed")).toBe(true);
    fireEvent.pointerUp(copy);
    expect(copy.hasAttribute("data-pressed")).toBe(false);
  });

  it("drops the mark when the press is cancelled (a scroll takes the finger over)", () => {
    const { copy } = renderButtons();
    fireEvent.pointerDown(copy);
    fireEvent.pointerCancel(copy);
    expect(copy.hasAttribute("data-pressed")).toBe(false);
  });

  it("never marks a disabled button", () => {
    const { del } = renderButtons();
    fireEvent.pointerDown(del);
    expect(del.hasAttribute("data-pressed")).toBe(false);
  });
});
