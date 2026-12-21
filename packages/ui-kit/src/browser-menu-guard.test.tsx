// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { NO_BROWSER_MENU } from "./browser-menu-guard.ts";
import { UiRoot } from "./ui-root.tsx";

// The browser's own context menu (brief 11.6; owner report 2026-12-21: both menus on a held right button).

afterEach(cleanup);

function renderPage() {
  render(
    <UiRoot input="fine" theme="system">
      <section {...NO_BROWSER_MENU} aria-label="Zone">
        <input aria-label="Name in zone" />
      </section>
      <aside aria-label="Elsewhere" />
      <input aria-label="Name" />
    </UiRoot>,
  );
}

/** Whether a `contextmenu` on `target` was let through to the browser. */
const browserMenu = (target: Element) => fireEvent.contextMenu(target);

describe("the browser menu guard of UiRoot", () => {
  it("keeps the browser's menu away on marked areas and on the page behind a modal menu", () => {
    renderPage();
    const zone = screen.getByRole("region", { name: "Zone" });
    expect(browserMenu(zone)).toBe(false);
    expect(browserMenu(zone.ownerDocument.documentElement)).toBe(false);
    expect(browserMenu(zone.ownerDocument.body)).toBe(false);
  });

  it("leaves it to text fields, also on marked areas, and to the rest of the page", () => {
    renderPage();
    expect(browserMenu(screen.getByRole("textbox", { name: "Name in zone" }))).toBe(true);
    expect(browserMenu(screen.getByRole("textbox", { name: "Name" }))).toBe(true);
    expect(browserMenu(screen.getByRole("complementary", { name: "Elsewhere" }))).toBe(true);
  });

  it("keeps it away on the release of a right press that began on a marked area (Windows order)", () => {
    renderPage();
    const elsewhere = screen.getByRole("complementary", { name: "Elsewhere" });
    fireEvent.pointerDown(screen.getByRole("region", { name: "Zone" }), { button: 2 });
    fireEvent.pointerUp(elsewhere, { button: 2 });
    expect(browserMenu(elsewhere)).toBe(false);
    // Only that one: the next right click elsewhere is the browser's again.
    fireEvent.pointerDown(elsewhere, { button: 2 });
    expect(browserMenu(elsewhere)).toBe(true);
  });
});
