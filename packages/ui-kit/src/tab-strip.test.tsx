// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
    fireEvent.click(screen.getByRole("button", { name: "Close Music" }));
    fireEvent.click(screen.getByRole("button", { name: "Close Movies" }));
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
    expect(screen.queryByRole("button", { name: "Close Movies" })).toBeNull();
    expect(screen.getByRole("button", { name: "Close Music" })).toBeTruthy();
  });

  it("gives a tab that cannot be closed (a panel's last) no close button", () => {
    renderStrip([], [{ id: "t1", label: "Movies", locked: false, closable: false }]);
    expect(screen.queryByRole("button", { name: "Close Movies" })).toBeNull();
  });

  it("draws no close buttons when the app cannot close tabs", () => {
    renderStrip([], [{ id: "t1", label: "Movies", locked: false }], false);
    expect(screen.queryByRole("button", { name: "Close Movies" })).toBeNull();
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
    expect(screen.getByRole("button", { name: "Close /media/music/audio" })).toBeTruthy();
  });
});
