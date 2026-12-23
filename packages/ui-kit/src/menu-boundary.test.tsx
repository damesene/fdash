// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, type MenuAnchor } from "./menu.tsx";
import { MENU_BOUNDARY_MARK } from "./menu-boundary.tsx";
import { UiRoot } from "./ui-root.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ITEMS = [{ id: "add", label: "Add current folder" }];

/** A panel (marked as a menu boundary, 400 px wide from x 0) with a button that opens a menu. */
function Panel(props: { readonly marked: boolean }) {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  return (
    <UiRoot input="fine" theme="light">
      <section
        aria-label="Left panel"
        {...(props.marked ? MENU_BOUNDARY_MARK : {})}
        ref={(element) => {
          if (element === null) return;
          vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 600));
        }}
      >
        <span ref={(element) => setAnchor((now) => now ?? element)}>Bookmarks</span>
      </section>
      {anchor === null ? null : (
        <Menu
          label="Bookmarks"
          items={ITEMS}
          anchor={anchor}
          onSelect={() => undefined}
          onClose={() => undefined}
        />
      )}
    </UiRoot>
  );
}

describe("Menu boundary", () => {
  it("keeps a menu anchored in a marked region inside it sideways (a window-tall boundary)", () => {
    render(<Panel marked />);
    expect(screen.getByRole("menu", { name: "Bookmarks" })).toBeTruthy();
    const boundary = screen.getByTestId("menu-boundary");
    expect(boundary.style.getPropertyValue("--menu-boundary-left")).toBe("0px");
    expect(boundary.style.getPropertyValue("--menu-boundary-width")).toBe("400px");
  });

  it("has no boundary outside a marked region", () => {
    render(<Panel marked={false} />);
    expect(screen.getByRole("menu", { name: "Bookmarks" })).toBeTruthy();
    expect(screen.queryByTestId("menu-boundary")).toBeNull();
  });
});
