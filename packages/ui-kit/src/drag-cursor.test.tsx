// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type DragCursor, useDragCursor } from "./drag-cursor.ts";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

function Drag(props: { readonly cursor: DragCursor | null }) {
  useDragCursor(props.cursor);
  return null;
}

function renderDrags(first: DragCursor | null, second: DragCursor | null = null) {
  return (
    <UiRoot input="fine" theme="light">
      <Drag cursor={first} />
      <Drag cursor={second} />
    </UiRoot>
  );
}

const shown = () => screen.getByTestId("ui-root").getAttribute("data-drag-cursor");

describe("useDragCursor", () => {
  it("shows a drag's cursor on the root while it runs, live as it changes, and resets after", () => {
    const { rerender, unmount } = render(renderDrags(null));
    expect(shown()).toBeNull();
    rerender(renderDrags("grabbing"));
    expect(shown()).toBe("grabbing");
    rerender(renderDrags("copy"));
    expect(shown()).toBe("copy");
    rerender(renderDrags(null));
    expect(shown()).toBeNull();
    rerender(renderDrags("grabbing"));
    unmount();
  });

  it("keeps a running drag's cursor when another drag stays idle or ends", () => {
    const { rerender } = render(renderDrags(null, "copy"));
    expect(shown()).toBe("copy");
    rerender(renderDrags("grabbing", "copy"));
    rerender(renderDrags("grabbing", null));
    expect(shown()).toBe("grabbing");
  });
});
