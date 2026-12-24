// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AppMenuButton } from "./app-menu-button.tsx";
import { Button } from "./button.tsx";
import { TabStrip } from "./tab-strip.tsx";
import { TitleBar } from "./title-bar.tsx";
import { type InputDensity, UiRoot } from "./ui-root.tsx";
import { DRAG_REGION, NO_DRAG_REGION } from "./window-region.ts";

afterEach(cleanup);

const classesOf = (element: Element) => element.getAttribute("class")?.split(/\s+/) ?? [];
const has = (element: Element, classes: string) =>
  classes.split(" ").every((name) => classesOf(element).includes(name));

function renderBar(input: InputDensity = "fine", opened: HTMLElement[] = [], expanded = false) {
  render(
    <UiRoot input={input} theme="system">
      <TitleBar className="flex">
        <AppMenuButton
          iconSrc="/icon.svg"
          label="fdash"
          showName={input === "fine"}
          expanded={expanded}
          onOpen={(anchor) => opened.push(anchor)}
        />
        <TabStrip
          label="Tabs"
          tabs={[{ id: "a", label: "work", locked: false }]}
          activeTabId="a"
          lockedLabel="locked"
          newTabLabel="New tab"
          panelActive
          closeLabel={(tabLabel) => `Close ${tabLabel}`}
          onActivate={() => undefined}
          onNewTab={() => undefined}
        />
      </TitleBar>
    </UiRoot>,
  );
}

describe("TitleBar (ADR-0028)", () => {
  it("is the banner, a window drag region as tall as the title bar area and its line under the overlay", () => {
    renderBar();
    const banner = screen.getByRole("banner");
    expect(has(banner, DRAG_REGION)).toBe(true);
    expect(has(banner, "h-(--fd-header-height) min-h-(--fd-header-min-height) pt-(--fd-titlebar-top)")).toBe(
      true,
    );
  });

  it("leaves every control and the tab strip's scroll area out of the drag region", () => {
    renderBar();
    for (const button of screen.getAllByRole("button")) expect(has(button, NO_DRAG_REGION)).toBe(true);
    for (const tab of screen.getAllByRole("tab")) expect(has(tab, NO_DRAG_REGION)).toBe(true);
    // The strip's scroll area holds the tab list and the New tab button, which is no tab, so it
    // is outside the tab list (m6-accessibility item 13).
    const scrollArea = screen.getByTestId("tab-strip-scroller");
    expect(within(scrollArea).getByRole("tablist")).toBeTruthy();
    expect(within(scrollArea).getByRole("button", { name: "New tab" })).toBeTruthy();
    expect(within(screen.getByRole("tablist")).queryByRole("button", { name: "New tab" })).toBeNull();
    expect(has(scrollArea, `overflow-x-auto ${NO_DRAG_REGION}`)).toBe(true);
  });

  it("gives every button the no-drag region, also outside a title bar (where it does nothing)", () => {
    render(<Button>Save</Button>);
    expect(has(screen.getByRole("button", { name: "Save" }), NO_DRAG_REGION)).toBe(true);
  });
});

describe("AppMenuButton", () => {
  it("shows the icon, the app's name and a chevron, and opens the menu at itself", () => {
    const opened: HTMLElement[] = [];
    renderBar("fine", opened);
    const logo = screen.getByRole("button", { name: "fdash" });
    expect(logo.textContent).toBe("fdash");
    expect(within(logo).queryByRole("img")).toBeNull();
    expect(logo.getAttribute("aria-haspopup")).toBe("menu");
    expect(logo.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(logo);
    expect(opened).toEqual([logo]);
  });

  it("is named by the app's name when it shows only the icon, and announces a sheet on touch", () => {
    renderBar("coarse", [], true);
    const logo = screen.getByRole("button", { name: "fdash" });
    expect(logo.textContent).toBe("");
    expect(screen.getByRole("img", { name: "fdash" })).toBeTruthy();
    expect(logo.getAttribute("aria-haspopup")).toBe("dialog");
    expect(logo.getAttribute("aria-expanded")).toBe("true");
  });
});
