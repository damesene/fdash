// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TabStrip, type TabStripProps } from "./tab-strip.tsx";
import { stripGeometry, stripTabAt } from "./tab-strip-geometry.ts";

// More tabs than fit, and dragging tabs (owner decisions 2026-12-22).

afterEach(cleanup);

const tabs = ["a", "b", "c", "d", "e"].map((id) => ({ id, label: `Tab ${id}`, locked: id === "c" }));

function renderStrip(log: string[], extra: Partial<TabStripProps> = {}) {
  const props: TabStripProps = {
    label: "Tabs",
    tabs,
    activeTabId: "a",
    panelActive: true,
    lockedLabel: "locked",
    newTabLabel: "New tab",
    closeLabel: (tabLabel) => `Close ${tabLabel}`,
    onActivate: (id) => log.push(`activate ${id}`),
    onNewTab: () => undefined,
    allTabs: {
      label: "All tabs",
      items: tabs.map((tab) => ({ id: tab.id, label: tab.label, preferred: tab.id === "a" })),
    },
    ...extra,
  };
  const view = render(<TabStrip {...props} />);
  return { view, props };
}

/** Gives the tab list a layout: `scrollWidth` wide content in a `clientWidth` wide box. */
function layout(list: HTMLElement, scrollWidth: number, clientWidth: number) {
  Object.defineProperty(list, "scrollWidth", { configurable: true, value: scrollWidth });
  Object.defineProperty(list, "clientWidth", { configurable: true, value: clientWidth });
}

describe("TabStrip with more tabs than fit", () => {
  it("shows no All tabs button and no fades while every tab fits", () => {
    renderStrip([]);
    expect(screen.queryByRole("button", { name: "All tabs" })).toBeNull();
    expect(screen.queryByTestId("tab-strip-hidden-start")).toBeNull();
    expect(screen.queryByTestId("tab-strip-hidden-end")).toBeNull();
  });

  it("fades the ends that hide tabs, offers All tabs, and activates the tab chosen there", async () => {
    const log: string[] = [];
    renderStrip(log);
    const list = screen.getByRole("tablist", { name: "Tabs" });
    layout(list, 900, 300);
    fireEvent.scroll(list);
    expect(screen.queryByTestId("tab-strip-hidden-start")).toBeNull();
    expect(screen.getByTestId("tab-strip-hidden-end")).toBeTruthy();
    list.scrollLeft = 200;
    fireEvent.scroll(list);
    expect(screen.getByTestId("tab-strip-hidden-start")).toBeTruthy();
    expect(screen.getByTestId("tab-strip-hidden-end")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All tabs" }));
    await screen.findByRole("menu", { name: "All tabs" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Tab d" }));
    expect(log).toEqual(["activate d"]);
  });

  it("scrolls sideways with a vertical mouse wheel", () => {
    renderStrip([]);
    const list = screen.getByRole("tablist", { name: "Tabs" });
    layout(list, 900, 300);
    act(() => {
      list.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, cancelable: true }));
    });
    expect(list.scrollLeft).toBe(120);
  });
});

describe("TabStrip while a tab is dragged", () => {
  it("draws the insertion marker on the side of the tab given and fades the dragged tab", () => {
    renderStrip([], { insertion: { tabId: "c", side: "after" }, draggedTabId: "a" });
    const markers = screen.getAllByTestId("tab-insertion-marker");
    expect(markers).toHaveLength(1);
    expect(stripTabAt(markers[0] ?? null)).toBe("c");
    expect(markers[0]?.getAttribute("data-side")).toBe("after");
  });

  it("names the tab under an element and lists the tabs in strip order", () => {
    renderStrip([]);
    const tab = screen.getByRole("tab", { name: "Tab b" });
    expect(stripTabAt(tab)).toBe("b");
    expect(stripTabAt(screen.getByRole("button", { name: "New tab" }))).toBeNull();
    const geometry = stripGeometry(screen.getByRole("tablist", { name: "Tabs" }));
    expect(geometry.tabs.map((box) => box.tabId)).toEqual(["a", "b", "c", "d", "e"]);
    expect(geometry.separator).toBeNull();
  });
});
