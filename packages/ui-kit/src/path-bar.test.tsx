// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PathBar } from "./path-bar.tsx";

afterEach(cleanup);

describe("PathBar menu by keyboard (m6-accessibility item 8)", () => {
  it("makes the more button a tab stop and opens the path menu on Shift+F10 at the focused control", () => {
    const opened: HTMLElement[] = [];
    render(
      <PathBar
        label="Path"
        crumbs={[
          { id: "root", label: "Root" },
          { id: "a", label: "Movies" },
        ]}
        text="/Movies"
        editLabel="Edit path"
        inputLabel="Path"
        onCrumb={() => undefined}
        onSubmit={() => undefined}
        editToken={0}
        onDone={() => undefined}
        menu={{ label: "Path menu", onOpen: (anchor) => opened.push(anchor) }}
      />,
    );
    const more = screen.getByRole("button", { name: "Path menu" });
    expect(more.getAttribute("tabindex")).toBeNull();
    fireEvent.keyDown(more, { key: "F10", shiftKey: true });
    const crumb = screen.getByRole("button", { name: "Movies" });
    fireEvent.keyDown(crumb, { key: "ContextMenu" });
    fireEvent.keyDown(crumb, { key: "a" });
    expect(opened).toEqual([more, crumb]);
  });

  it("opens the right-click menu below the focused crumb where the row has no more button", () => {
    const points: { x: number; y: number }[] = [];
    render(
      <PathBar
        label="Path"
        crumbs={[{ id: "root", label: "Root" }]}
        text="/"
        editLabel="Edit path"
        inputLabel="Path"
        onCrumb={() => undefined}
        onSubmit={() => undefined}
        editToken={0}
        onDone={() => undefined}
        onContextMenu={(point) => points.push(point)}
      />,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "Root" }), { key: "F10", shiftKey: true });
    expect(points).toHaveLength(1);
  });
});
