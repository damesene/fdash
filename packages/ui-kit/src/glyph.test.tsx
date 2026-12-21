// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ActionBar } from "./action-bar.tsx";
import { Glyph } from "./glyph.tsx";
import { Menu } from "./menu.tsx";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24"/></svg>';

describe("Glyph", () => {
  it("draws a built-in command's icon alone, without the plugin badge", () => {
    const { container } = render(<Glyph source="copy" />);
    expect(container.innerHTML).toMatch(/^<svg [^>]*aria-hidden="true"/);
    expect(screen.queryByTestId("plugin-badge")).toBeNull();
    render(<Glyph source={{ name: "copy" }} />);
    expect(screen.queryByTestId("plugin-badge")).toBeNull();
  });

  it("draws a plugin command's own SVG as a mask, with the plugin badge, hidden from assistive technology", () => {
    const { container } = render(<Glyph source={{ name: "command", svg: SVG, plugin: true }} />);
    const icon = screen.getByTestId("plugin-icon");
    expect(icon.style.getPropertyValue("--fd-glyph-mask")).toBe(
      `url("data:image/svg+xml,${encodeURIComponent(SVG)}")`,
    );
    // Never inline markup: the only svg drawn is the badge's puzzle.
    expect(container.innerHTML).not.toContain("M0 0h24");
    expect(screen.getByTestId("plugin-badge")).toBeTruthy();
    expect(container.innerHTML).toMatch(/^<span aria-hidden="true"/);
  });

  it("puts the badge on a plugin command without its own icon too", () => {
    render(<Glyph source={{ name: "command", plugin: true }} />);
    expect(screen.queryByTestId("plugin-icon")).toBeNull();
    expect(screen.getByTestId("plugin-badge")).toBeTruthy();
  });

  it("badges plugin commands in a menu and on the action bar, named by their titles alone", () => {
    render(
      <UiRoot input="fine" theme="system">
        <Menu
          title="File actions"
          items={[
            { id: "copy", label: "Copy", icon: "copy" },
            {
              id: "plugin.zip.pack",
              label: "Pack into zip",
              icon: { name: "command", svg: SVG, plugin: true },
            },
          ]}
          onClose={() => undefined}
          onSelect={() => undefined}
        />
      </UiRoot>,
    );
    const menu = screen.getByRole("menu", { name: "File actions" });
    const copy = within(menu).getByRole("menuitem", { name: "Copy" });
    const pack = within(menu).getByRole("menuitem", { name: "Pack into zip" });
    expect(within(copy).queryByTestId("plugin-badge")).toBeNull();
    expect(within(pack).getByTestId("plugin-badge")).toBeTruthy();
    cleanup();
    render(
      <ActionBar
        label="Actions"
        buttons={[
          { key: "copy", label: "Copy", icon: "copy", enabled: true },
          {
            key: "plugin.zip.pack",
            label: "Pack into zip",
            icon: { name: "command", plugin: true },
            enabled: true,
          },
        ]}
        onSelect={() => undefined}
      />,
    );
    expect(
      within(screen.getByRole("button", { name: "Pack into zip" })).getByTestId("plugin-badge"),
    ).toBeTruthy();
    expect(within(screen.getByRole("button", { name: "Copy" })).queryByTestId("plugin-badge")).toBeNull();
  });
});
