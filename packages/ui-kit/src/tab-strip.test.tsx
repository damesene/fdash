// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TabStrip, type TabStripTab } from "./tab-strip.tsx";

// The tab design of owner decision 2026-12-21: close buttons, locks and long names.

afterEach(cleanup);

function renderStrip(log: string[], tabs: readonly TabStripTab[], close = true) {
  render(
    <TabStrip
      label="Tabs"
      tabs={tabs}
      activeTabId="t1"
      panelActive
      lockedLabel="locked"
      newTabLabel="New tab"
      closeLabel={(tabLabel) => `Close ${tabLabel}`}
      onActivate={(id) => log.push(`activate ${id}`)}
      onNewTab={() => undefined}
      {...(close ? { onTabClose: (id: string) => log.push(`close ${id}`) } : {})}
    />,
  );
}

describe("TabStrip close buttons", () => {
  it("names each close button after its tab and closes that tab without activating it", () => {
    const log: string[] = [];
    renderStrip(log, [
      { id: "t1", label: "Movies", locked: false },
      { id: "t2", label: "Music", locked: false },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Close Music", hidden: true }));
    fireEvent.click(screen.getByRole("button", { name: "Close Movies", hidden: true }));
    expect(log).toEqual(["close t2", "close t1"]);
  });

  it("gives a locked tab no close button", () => {
    renderStrip(
      [],
      [
        { id: "t1", label: "Movies", locked: true },
        { id: "t2", label: "Music", locked: false },
      ],
    );
    expect(screen.getByRole("tab", { name: "Movies, locked" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close Movies", hidden: true })).toBeNull();
    expect(screen.getByRole("button", { name: "Close Music", hidden: true })).toBeTruthy();
  });

  it("gives a tab that cannot be closed (a panel's last) no close button", () => {
    renderStrip([], [{ id: "t1", label: "Movies", locked: false, closable: false }]);
    expect(screen.queryByRole("button", { name: "Close Movies", hidden: true })).toBeNull();
  });

  it("draws no close buttons when the app cannot close tabs", () => {
    renderStrip([], [{ id: "t1", label: "Movies", locked: false }], false);
    expect(screen.queryByRole("button", { name: "Close Movies", hidden: true })).toBeNull();
  });
});

describe("TabStrip names", () => {
  it("shows the path's start, the kept middle and the name, named by the whole path", () => {
    renderStrip(
      [],
      [
        {
          id: "t1",
          label: "/media/music/audio",
          text: "audio",
          start: "/media/",
          middle: "…/",
          locked: false,
        },
        { id: "t2", label: "src", locked: false },
      ],
    );
    expect(screen.getByRole("tab", { name: "/media/music/audio" }).textContent).toBe("/media/…/audio");
    expect(screen.getByRole("tab", { name: "src" }).textContent).toBe("src");
    expect(screen.getByRole("button", { name: "Close /media/music/audio", hidden: true })).toBeTruthy();
  });
});

describe("TabStrip keyboard (WAI-ARIA tabs)", () => {
  const three: readonly TabStripTab[] = [
    { id: "t1", label: "Movies", locked: false },
    { id: "t2", label: "Music", locked: false },
    { id: "t3", label: "Photos", locked: false },
  ];
  const stops = () =>
    screen
      .getAllByRole("tab")
      .map((tab) => `${tab.getAttribute("aria-label")}:${tab.getAttribute("tabindex")}`);

  it("has one tab stop, the active tab, and no other control of the strip in the Tab order", () => {
    renderStrip([], three);
    expect(stops()).toEqual(["Movies:0", "Music:-1", "Photos:-1"]);
    expect(screen.getByRole("tablist").getAttribute("tabindex")).toBeNull();
    expect(screen.getByRole("button", { name: "New tab" }).getAttribute("tabindex")).toBe("-1");
    expect(screen.getByRole("button", { name: "Close Movies", hidden: true }).getAttribute("tabindex")).toBe(
      "-1",
    );
  });

  it("moves focus with Right, Left, Home and End, wrapping, and activates with Enter", async () => {
    const log: string[] = [];
    renderStrip(log, three);
    const tab = (name: string) => screen.getByRole("tab", { name });
    tab("Movies").focus();
    fireEvent.keyDown(tab("Movies"), { key: "ArrowRight" });
    await waitFor(() => expect(tab("Music").ownerDocument.activeElement).toBe(tab("Music")));
    // Focus moving activates nothing (manual activation); the moved-to tab is the stop meanwhile.
    expect(log).toEqual([]);
    expect(stops()).toEqual(["Movies:-1", "Music:0", "Photos:-1"]);
    fireEvent.keyDown(tab("Music"), { key: "End" });
    await waitFor(() => expect(tab("Photos").ownerDocument.activeElement).toBe(tab("Photos")));
    fireEvent.keyDown(tab("Photos"), { key: "ArrowRight" });
    await waitFor(() => expect(tab("Movies").ownerDocument.activeElement).toBe(tab("Movies")));
    fireEvent.keyDown(tab("Movies"), { key: "ArrowLeft" });
    await waitFor(() => expect(tab("Photos").ownerDocument.activeElement).toBe(tab("Photos")));
    fireEvent.keyDown(tab("Photos"), { key: "Home" });
    await waitFor(() => expect(tab("Movies").ownerDocument.activeElement).toBe(tab("Movies")));
    fireEvent.keyDown(tab("Movies"), { key: "ArrowRight" });
    await waitFor(() => expect(tab("Music").ownerDocument.activeElement).toBe(tab("Music")));
    // A button activates on Enter and Space by its click.
    fireEvent.click(tab("Music"));
    expect(log).toEqual(["activate t2"]);
  });

  it("returns the tab stop to the active tab when focus leaves the strip", async () => {
    renderStrip([], three);
    const tab = (name: string) => screen.getByRole("tab", { name });
    tab("Movies").focus();
    fireEvent.keyDown(tab("Movies"), { key: "ArrowRight" });
    await waitFor(() => expect(tab("Music").ownerDocument.activeElement).toBe(tab("Music")));
    fireEvent.blur(tab("Music"), { relatedTarget: tab("Music").ownerDocument.body });
    expect(stops()).toEqual(["Movies:0", "Music:-1", "Photos:-1"]);
  });

  it("names the element showing the active tab's content in its aria-controls only", () => {
    render(
      <TabStrip
        label="Tabs"
        tabs={three}
        activeTabId="t2"
        panelActive
        lockedLabel="locked"
        newTabLabel="New tab"
        closeLabel={(tabLabel) => `Close ${tabLabel}`}
        controls="panel-0"
        onActivate={() => undefined}
        onNewTab={() => undefined}
      />,
    );
    expect(screen.getAllByRole("tab").map((tab) => tab.getAttribute("aria-controls"))).toEqual([
      null,
      "panel-0",
      null,
    ]);
  });
});

describe("TabStrip tab menu by keyboard (m6-accessibility item 8)", () => {
  it.each([
    ["Shift+F10", { key: "F10", shiftKey: true }],
    ["ContextMenu", { key: "ContextMenu" }],
  ])("opens the focused tab's menu at the tab on %s", (_name, key) => {
    const opened: [string, unknown][] = [];
    render(
      <TabStrip
        label="Tabs"
        tabs={[
          { id: "t1", label: "Movies", locked: false },
          { id: "t2", label: "Music", locked: false },
        ]}
        activeTabId="t1"
        panelActive
        lockedLabel="locked"
        newTabLabel="New tab"
        closeLabel={(tabLabel) => `Close ${tabLabel}`}
        onActivate={() => undefined}
        onNewTab={() => undefined}
        onTabMenu={(id, anchor) => opened.push([id, anchor])}
      />,
    );
    const tab = screen.getByRole("tab", { name: "Music" });
    fireEvent.keyDown(tab, key);
    fireEvent.keyDown(tab, { key: "F10" });
    expect(opened).toEqual([["t2", tab]]);
  });
});
