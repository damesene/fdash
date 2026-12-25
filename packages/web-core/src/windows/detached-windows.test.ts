import type { DetachedTab } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { MemoryWindowHost } from "../testing/memory-window-host.ts";
import { CLOSED_AFTER_MS, DETACH_LIMIT_MS, DetachedWindows } from "./detached-windows.ts";

const tabOf = (data: unknown): DetachedTab => ({ kind: "viewer", dataVersion: 2, data });

/** The app's window with the tab `t1`, and its windows `w1`, `w2`, ... */
function app(returned?: readonly string[]) {
  const host = new MemoryWindowHost();
  const tabs = new Map([["t1", tabOf("here")]]);
  const said: unknown[][] = [];
  const timers = new Set<() => void>();
  const delays: number[] = [];
  let room = true;
  let ids = 0;
  const windows = new DetachedWindows(
    {
      host,
      newId: () => `w${++ids}`,
      later: (action, delayMs) => {
        delays.push(delayMs);
        timers.add(action);
        return () => timers.delete(action);
      },
      owner: {
        tab: (tabId) => tabs.get(tabId),
        detached: (tabId, windowId, tab) => {
          tabs.delete(tabId);
          said.push(["detached", tabId, windowId, tab.data]);
        },
        stayed: (tabId, why) => said.push(["stayed", tabId, why]),
        changed: (windowId, tab) => said.push(["changed", windowId, tab.data]),
        attach: (windowId, tab) => {
          said.push(["attach", windowId, tab.data]);
          return room;
        },
        closed: (windowId) => said.push(["closed", windowId]),
        returned: () => said.push(["returned"]),
      },
    },
    returned,
  );
  /** The tab is shown in the window `w1`. */
  const shown = () => {
    windows.detach("t1");
    host.say({ type: "ready", windowId: "w1" });
    host.say({ type: "shown", windowId: "w1" });
    said.length = 0;
  };
  const noRoom = () => {
    room = false;
  };
  return { host, tabs, said, timers, delays, windows, shown, noRoom };
}

describe("DetachedWindows", () => {
  it("lets the tab go only when the new window shows it", () => {
    const { host, said, timers, windows } = app();
    windows.detach("t1");
    host.say({ type: "ready", windowId: "w1" });
    expect(host.posted).toEqual([{ type: "tab", windowId: "w1", tab: tabOf("here") }]);
    expect(said).toEqual([]);
    host.say({ type: "shown", windowId: "w1" });
    host.say({ type: "shown", windowId: "w1" });
    expect(said).toEqual([["detached", "t1", "w1", "here"]]);
    expect(timers.size).toBe(0);
  });

  it("opens one window for a tab, however often it is asked", () => {
    const { host, windows } = app();
    windows.detach("t1");
    windows.detach("t1");
    expect(host.openWindows).toEqual(["w1"]);
  });

  it("keeps the tab when no window opens, when it is closed and when it stays silent", () => {
    const blocked = app();
    blocked.host.blocked = true;
    blocked.windows.detach("t1");
    expect(blocked.said).toEqual([["stayed", "t1", "blocked"]]);

    const closed = app();
    closed.windows.detach("t1");
    closed.host.closeByUser("w1");
    expect(closed.said).toEqual([["stayed", "t1", "closed"]]);
    expect(closed.timers.size).toBe(0);

    const silent = app();
    silent.windows.detach("t1");
    for (const pass of [...silent.timers]) pass();
    expect(silent.said).toEqual([["stayed", "t1", "silent"]]);
    expect(silent.host.openWindows).toEqual([]);
    // Its word comes too late.
    silent.host.say({ type: "shown", windowId: "w1" });
    expect(silent.said).toHaveLength(1);
  });

  it("closes a window whose tab was closed before it was shown", () => {
    for (const type of ["ready", "shown"] as const) {
      const { host, tabs, said, timers, windows } = app();
      windows.detach("t1");
      tabs.clear();
      host.say({ type, windowId: "w1" });
      expect([host.openWindows, said, timers.size]).toEqual([[], [], 0]);
    }
  });

  it("gives a window that was reloaded the tab as it was last", () => {
    const { host, said, shown } = app();
    shown();
    host.say({ type: "changed", windowId: "w1", tab: tabOf("further") });
    expect(said).toEqual([["changed", "w1", "further"]]);
    host.say({ type: "ready", windowId: "w1" });
    expect(host.posted.at(-1)).toEqual({ type: "tab", windowId: "w1", tab: tabOf("further") });
  });

  it("takes the tab back and closes the window, unless there is no room", () => {
    const back = app();
    back.shown();
    back.host.say({ type: "attach", windowId: "w1", tab: tabOf("last") });
    expect([back.said, back.host.openWindows]).toEqual([[["attach", "w1", "last"]], []]);

    const full = app();
    full.shown();
    full.noRoom();
    full.host.say({ type: "attach", windowId: "w1", tab: tabOf("last") });
    expect(full.host.openWindows).toEqual(["w1"]);
    expect(full.host.posted.at(-1)).toEqual({ type: "full", windowId: "w1" });
  });

  it("closes the tab with its window once the app has outlived it for a moment", () => {
    const { host, said, timers, delays, shown } = app();
    shown();
    host.closeByUser("w1");
    expect([said, delays]).toEqual([[], [DETACH_LIMIT_MS, CLOSED_AFTER_MS]]);
    for (const pass of [...timers]) pass();
    expect(said).toEqual([["closed", "w1"]]);
  });

  it("closes its windows with the app's and gives their tabs back", () => {
    for (const how of ["leave", "close"] as const) {
      const { host, said, shown, windows } = app();
      shown();
      if (how === "leave") host.leave();
      else windows.close();
      host.say({ type: "changed", windowId: "w1", tab: tabOf("late") });
      expect([host.openWindows, said]).toEqual([[], [["returned"]]]);
    }
  });

  it("takes the tab back when the app goes right after its window: the browser quits", () => {
    const { host, said, timers, shown } = app();
    shown();
    host.closeByUser("w1");
    expect([said, timers.size]).toEqual([[], 1]);
    host.leave();
    expect([said, timers.size]).toEqual([[["returned"]], 0]);
  });

  it("says nothing of a tab the user closed before its window showed it", () => {
    for (const end of ["limit", "closed"] as const) {
      const { host, tabs, said, timers, windows } = app();
      windows.detach("t1");
      tabs.delete("t1");
      if (end === "closed") host.closeByUser("w1");
      else for (const action of [...timers]) action();
      expect([said, host.openWindows]).toEqual([[], []]);
    }
  });

  it("keeps the tab of a window that cannot show it, and closes the window", () => {
    const { host, said, timers, windows } = app();
    windows.detach("t1");
    host.say({ type: "ready", windowId: "w1" });
    host.say({ type: "attach", windowId: "w1", tab: tabOf("here") });
    expect([said, host.openWindows, timers.size]).toEqual([[["stayed", "t1", "refused"]], [], 0]);
  });

  it("still opens windows after the browser brought the app's window back", () => {
    const { host, tabs, windows, shown } = app();
    shown();
    host.leave();
    tabs.set("t1", tabOf("again"));
    windows.detach("t1");
    host.say({ type: "ready", windowId: "w2" });
    expect(host.posted.at(-1)).toMatchObject({ type: "tab", windowId: "w2" });
  });

  it("closes windows left over by a crash, whose tabs are back", () => {
    expect(app(["old1", "old2"]).host.posted).toEqual([
      { type: "close", windowId: "old1" },
      { type: "close", windowId: "old2" },
    ]);
  });

  it("does not listen to windows of another window of the app", () => {
    const { host, said } = app();
    host.say({ type: "ready", windowId: "other" });
    host.say({ type: "attach", windowId: "other", tab: tabOf(1) });
    expect([host.posted, said]).toEqual([[], []]);
  });
});
