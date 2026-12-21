// @vitest-environment happy-dom
import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type WorkspaceState,
  workspaceReducer,
} from "@fdash/web-core";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderWithApp } from "../../../test-support/render.tsx";
import { PhoneTabs, type PhoneTabsProps } from "./phone-tabs.tsx";

afterEach(cleanup);

/** Two tabs in the left panel ("a" active) and one in the right ("r"); all show the roots overview. */
function workspace(): WorkspaceState {
  const state = createWorkspace({ panels: ["left", "right"], tabs: ["a", "r"] });
  return workspaceReducer(
    workspaceReducer(state, {
      type: "openTab",
      panel: 0,
      id: "b",
      location: null,
      defaults: DEFAULT_TAB_DEFAULTS,
    }),
    { type: "activateTab", tabId: "a" },
  );
}

function props(events: string[], overrides: Partial<PhoneTabsProps> = {}): PhoneTabsProps {
  return {
    workspace: workspace(),
    bookmarksShown: false,
    roots: [],
    onActivateTab: (tabId) => events.push(`activate ${tabId}`),
    onNewTab: () => events.push("new"),
    onTabMenu: (tabId) => events.push(`menu ${tabId}`),
    onTabClose: (tabId) => events.push(`close ${tabId}`),
    viewportWidth: () => 400,
    ...overrides,
  };
}

function touch(target: Element, type: string, point: readonly [number, number] | null, time: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    value: point === null ? [] : [{ clientX: point[0], clientY: point[1] }],
  });
  Object.defineProperty(event, "timeStamp", { value: time });
  target.dispatchEvent(event);
}

describe("PhoneTabs", () => {
  it("shows both panels' tabs in one strip, the active one selected, and runs taps", () => {
    const events: string[] = [];
    renderWithApp(<PhoneTabs {...props(events)} />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(3);
    expect(screen.getByRole("tablist", { name: "Tabs" })).toBeTruthy();
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
    fireEvent.click(tabs[2] as Element);
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    expect(events).toEqual(["activate r", "new"]);
  });

  it("selects no tab while the Bookmarks page is shown", () => {
    renderWithApp(<PhoneTabs {...props([], { bookmarksShown: true })} />);
    expect(screen.queryByRole("tab", { selected: true })).toBeNull();
  });

  it("opens no tab menu for a long-press on New tab after a tab was pressed (W-6)", async () => {
    const events: string[] = [];
    renderWithApp(<PhoneTabs {...props(events)} />);
    const tabs = screen.getByRole("tablist", { name: "Tabs" });
    fireEvent.pointerDown(screen.getAllByRole("tab")[1] as Element);
    fireEvent.pointerUp(screen.getAllByRole("tab")[1] as Element);
    const plus = screen.getByRole("button", { name: "New tab" });
    fireEvent.pointerDown(plus);
    touch(plus, "touchstart", [200, 20], 0);
    await new Promise((resolve) => setTimeout(resolve, 500));
    touch(plus, "touchend", null, 500);
    expect(events).toEqual([]);
    // A long-press on a tab still opens its menu.
    fireEvent.pointerDown(screen.getAllByRole("tab")[0] as Element);
    touch(tabs, "touchstart", [200, 20], 0);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(events).toEqual(["menu a"]);
  });
});
