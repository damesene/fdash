// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AppMenuButton } from "./app-menu-button.tsx";
import { BusyOverlay } from "./busy-overlay.tsx";
import { Menu } from "./menu.tsx";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

describe("attention (brief 11.11)", () => {
  it("describes a menu item that waits for the user, and only that one", () => {
    render(
      <UiRoot input="fine" theme="system">
        <Menu
          label="App"
          items={[
            { id: "upload", label: "Upload" },
            { id: "settings", label: "Settings", attention: "Plugin changes wait for a restart" },
          ]}
          onSelect={() => undefined}
          onClose={() => undefined}
        />
      </UiRoot>,
    );
    const settings = screen.getByRole("menuitem", { name: "Settings" });
    expect(settings.getAttribute("aria-description")).toBe("Plugin changes wait for a restart");
    expect(screen.getByRole("menuitem", { name: "Upload" }).hasAttribute("aria-description")).toBe(false);
  });

  it("describes the app menu button while something in its menu waits", () => {
    const opened: string[] = [];
    render(
      <AppMenuButton
        iconSrc="/icon.svg"
        label="fdash"
        expanded={false}
        onOpen={() => opened.push("menu")}
        attention="Plugin changes wait for a restart"
      />,
    );
    const button = screen.getByRole("button", { name: "fdash" });
    expect(button.getAttribute("aria-description")).toBe("Plugin changes wait for a restart");
    fireEvent.click(button);
    expect(opened).toEqual(["menu"]);
  });

  it("covers the app with a named, busy overlay", () => {
    render(<BusyOverlay label="Restarting…" />);
    const overlay = screen.getByRole("alertdialog", { name: "Restarting…" });
    expect(overlay.getAttribute("aria-busy")).toBe("true");
    expect(overlay.textContent).toBe("Restarting…");
  });
});
