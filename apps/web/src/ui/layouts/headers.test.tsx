// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { renderWithApp } from "../../test-support/render.tsx";
import { DesktopHeader } from "./dual/desktop-header.tsx";
import type { HeaderModel } from "./layout-props.ts";
import { PhoneHeader } from "./single/phone-header.tsx";

afterEach(cleanup);

function model(menuOpen = false) {
  const opened: HTMLElement[] = [];
  const header: HeaderModel = { menuOpen, openMenu: (anchor) => void opened.push(anchor) };
  return { header, opened };
}

/** Stand-ins for the tab strips the layouts pass in. */
const strip = (name: string) => <div role="tablist" aria-label={name} />;

const HEADERS: readonly (readonly [string, (header: HeaderModel) => ReactNode])[] = [
  [
    "DesktopHeader",
    (header) => (
      <DesktopHeader {...header} split={50} tabs={[strip("Left panel tabs"), strip("Right panel tabs")]} />
    ),
  ],
  ["PhoneHeader", (header) => <PhoneHeader {...header} tabs={strip("Tabs")} />],
];

describe.each(HEADERS)("%s", (_name, render) => {
  it("is one banner headed by the app's name, its logo opening the app menu", () => {
    const { header, opened } = model();
    renderWithApp(render(header));
    const banner = screen.getByRole("banner");
    expect(within(banner).getByRole("heading", { level: 1, name: "fdash" })).toBeTruthy();
    const logo = within(banner).getByRole("button", { name: "fdash" });
    expect(logo.getAttribute("aria-expanded")).toBe("false");
    expect(logo.getAttribute("aria-haspopup")).toMatch(/^(menu|dialog)$/);
    fireEvent.click(logo);
    expect(opened).toEqual([logo]);
  });

  it("says when the app menu is open", () => {
    renderWithApp(render(model(true).header));
    expect(screen.getByRole("button", { name: "fdash" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("holds the tabs and no other command, and no messages", () => {
    renderWithApp(render(model().header));
    const banner = screen.getByRole("banner");
    expect(within(banner).getAllByRole("tablist").length).toBeGreaterThan(0);
    expect(within(banner).getAllByRole("button")).toEqual([
      within(banner).getByRole("button", { name: "fdash" }),
    ]);
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("the desktop header", () => {
  it("shows the app's name after the icon in its logo, the icon decorative", () => {
    renderWithApp(<DesktopHeader {...model().header} split={40} tabs={[null, null]} />);
    const logo = screen.getByRole("button", { name: "fdash" });
    expect(logo.textContent).toBe("fdash");
    expect(within(logo).queryByRole("img", { name: "fdash" })).toBeNull();
  });
});

describe("the phone header", () => {
  it("shows only the app icon in its logo, named fdash, and the chevron", () => {
    renderWithApp(<PhoneHeader {...model().header} tabs={null} />);
    const logo = screen.getByRole("button", { name: "fdash" });
    expect(logo.textContent).toBe("");
    expect(within(logo).getByRole("img", { name: "fdash" })).toBeTruthy();
  });
});
