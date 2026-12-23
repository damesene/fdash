// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CornerPanel } from "./corner-panel.tsx";

afterEach(cleanup);

function panel(open: boolean) {
  return (
    <>
      <button type="button">Files</button>
      <CornerPanel label="Jobs panel" open={open} pinned={false} onClose={() => undefined} anchor={<span />}>
        <button type="button">Clear</button>
        <button type="button" data-autofocus="">
          Row
        </button>
      </CornerPanel>
    </>
  );
}

const waitTask = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

describe("CornerPanel focus (m6-accessibility item 1)", () => {
  it("takes focus when opened from the keyboard and gives it back when it closes", async () => {
    const view = render(panel(false));
    const files = screen.getByRole("button", { name: "Files" });
    act(() => files.focus());
    fireEvent.keyDown(files.ownerDocument, { key: "j", altKey: true });
    view.rerender(panel(true));
    await waitTask();
    expect(files.ownerDocument.activeElement).toBe(screen.getByRole("button", { name: "Row" }));
    view.rerender(panel(false));
    await waitTask();
    expect(files.ownerDocument.activeElement).toBe(files);
  });

  it("leaves focus where it is when opened with a pointer", async () => {
    const view = render(panel(false));
    const files = screen.getByRole("button", { name: "Files" });
    act(() => files.focus());
    fireEvent.pointerDown(files.ownerDocument);
    view.rerender(panel(true));
    await waitTask();
    expect(files.ownerDocument.activeElement).toBe(files);
  });
});
