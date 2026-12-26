import type { DetachedTab, TabLuggage } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { MemoryWindowHost } from "../testing/memory-window-host.ts";
import { CLOSED_AFTER_MS, DETACH_LIMIT_MS, DetachedWindows, DRAWN_LATE_MS } from "./detached-windows.ts";
import { NO_LUGGAGE } from "./tab-carrier.ts";

const tabOf = (data: unknown): DetachedTab => ({ kind: "viewer", dataVersion: 2, data });

/** The app's window with the tab `t1`, and its windows `w1`, `w2`, ... */
function app(returned?: readonly string[]) {
  const host = new MemoryWindowHost();
  const tabs = new Map([["t1", tabOf("here")]]);
  const said: unknown[][] = [];
  const timers = new Set<() => void>();
  const delays: number[] = [];
  const clock = { now: 0 };
  /** What the plugin of a tab leaves for the window; `undefined`: it does not answer. */
  let luggage: TabLuggage | undefined = NO_LUGGAGE;
  const carried: string[] = [];
  const elsewhere: string[] = [];
  let room = true;
  let ids = 0;
  const windows = new DetachedWindows(
    {
      host,
      now: () => clock.now,
      newId: () => `w${++ids}`,
      later: (action, delayMs) => {
        delays.push(delayMs);
        timers.add(action);
        return () => timers.delete(action);
      },
      carrier: {
        pack: async (tabId) => {
          carried.push(`pack ${tabId}`);
          return luggage;
        },
        stay: (tabId) => void carried.push(`stay ${tabId}`),
        release: (tabId) => void carried.push(`release ${tabId}`),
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
        jobsElsewhere: (jobs) => void elsewhere.splice(0, elsewhere.length, ...jobs),
      },
    },
    returned,
  );
  /** The window asks for its tab and gets it. */
  const ready = async (windowId = "w1") => {
    host.say({ type: "ready", windowId });
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  };
  /** The tab is shown in the window `w1`. */
  const shown = async () => {
    windows.detach("t1");
    await ready();
    host.say({ type: "shown", windowId: "w1" });
    said.length = 0;
  };
  const noRoom = () => {
    room = false;
  };
  const leaves = (next: TabLuggage | undefined) => {
    luggage = next;
  };
  return {
    host,
    tabs,
    said,
    timers,
    delays,
    clock,
    windows,
    shown,
    noRoom,
    ready,
    carried,
    elsewhere,
    leaves,
  };
}

describe("DetachedWindows", () => {
  it("lets the tab go only when the new window shows it", async () => {
    const { host, said, timers, windows, ready, carried } = app();
    windows.detach("t1");
    await ready();
    expect(host.posted).toEqual([
      { type: "soon", windowId: "w1" },
      { type: "tab", windowId: "w1", tab: tabOf("here"), luggage: NO_LUGGAGE, until: DETACH_LIMIT_MS },
    ]);
    expect(said).toEqual([]);
    host.say({ type: "shown", windowId: "w1" });
    host.say({ type: "shown", windowId: "w1" });
    expect(said).toEqual([["detached", "t1", "w1", "here"]]);
    expect(timers.size).toBe(0);
    expect(carried).toEqual(["pack t1", "release t1"]);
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

  it("gives a window that was reloaded the tab as it was last", async () => {
    const { host, said, shown } = app();
    await shown();
    host.say({ type: "changed", windowId: "w1", tab: tabOf("further") });
    expect(said).toEqual([["changed", "w1", "further"]]);
    host.say({ type: "ready", windowId: "w1" });
    expect(host.posted.at(-1)).toEqual({
      type: "tab",
      windowId: "w1",
      tab: tabOf("further"),
      luggage: NO_LUGGAGE,
      until: DETACH_LIMIT_MS,
    });
  });

  it("takes the tab back and closes the window, unless there is no room", async () => {
    const back = app();
    await back.shown();
    back.host.say({ type: "attach", windowId: "w1", tab: tabOf("last"), luggage: NO_LUGGAGE, until: 9 });
    expect([back.said, back.host.openWindows]).toEqual([[["attach", "w1", "last"]], []]);

    const full = app();
    await full.shown();
    full.noRoom();
    full.host.say({ type: "attach", windowId: "w1", tab: tabOf("last"), luggage: NO_LUGGAGE, until: 9 });
    expect(full.host.openWindows).toEqual(["w1"]);
    expect(full.host.posted.at(-1)).toEqual({ type: "full", windowId: "w1" });
  });

  it("closes the tab with its window once the app has outlived it for a moment", async () => {
    const { host, said, timers, delays, shown } = app();
    await shown();
    host.closeByUser("w1");
    expect([said, delays]).toEqual([[], [DETACH_LIMIT_MS + DRAWN_LATE_MS, CLOSED_AFTER_MS]]);
    for (const pass of [...timers]) pass();
    expect(said).toEqual([["closed", "w1"]]);
  });

  it("closes its windows with the app's and gives their tabs back", async () => {
    for (const how of ["leave", "close"] as const) {
      const { host, said, shown, windows } = app();
      await shown();
      if (how === "leave") host.leave();
      else windows.close();
      host.say({ type: "changed", windowId: "w1", tab: tabOf("late") });
      expect([host.openWindows, said]).toEqual([[], [["returned"]]]);
    }
  });

  it("takes the tab back when the app goes right after its window: the browser quits", async () => {
    const { host, said, timers, shown } = app();
    await shown();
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
    host.say({ type: "attach", windowId: "w1", tab: tabOf("here"), luggage: NO_LUGGAGE, until: 9 });
    expect([said, host.openWindows, timers.size]).toEqual([[["stayed", "t1", "refused"]], [], 0]);
  });

  it("still opens windows after the browser brought the app's window back", async () => {
    const { host, tabs, windows, shown, ready } = app();
    await shown();
    host.leave();
    tabs.set("t1", tabOf("again"));
    windows.detach("t1");
    await ready("w2");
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
    host.say({ type: "attach", windowId: "other", tab: tabOf(1), luggage: NO_LUGGAGE, until: 9 });
    expect([host.posted, said]).toEqual([[], []]);
  });

  it("keeps the tab of a plugin that does not answer, and closes the window", async () => {
    const { host, said, timers, windows, ready, leaves, carried } = app();
    leaves(undefined);
    windows.detach("t1");
    await ready();
    expect([said, host.openWindows, timers.size]).toEqual([[["stayed", "t1", "busy"]], [], 0]);
    expect(carried).toEqual(["pack t1", "stay t1"]);
  });

  it("goes on with a tab whose window went while its plugin still answered", async () => {
    const { host, windows, ready, carried } = app();
    windows.detach("t1");
    const asked = ready();
    host.closeByUser("w1");
    await asked;
    expect(host.posted).toEqual([{ type: "soon", windowId: "w1" }]);
    expect(carried.at(-1)).toBe("stay t1");
  });

  it("leaves the jobs of a window to it until it is gone, also when it is loaded again", async () => {
    const { host, timers, windows, ready, leaves, elsewhere } = app();
    const [first, second] = [
      { id: "j1", isAwaited: true },
      { id: "j2", isAwaited: false },
    ];
    leaves({ places: [], jobs: [first] });
    windows.detach("t1");
    await ready();
    expect(elsewhere).toEqual([]);
    host.say({ type: "shown", windowId: "w1" });
    expect(elsewhere).toEqual(["j1"]);
    host.say({ type: "jobs", windowId: "w1", jobs: [first, second] });
    expect(elsewhere).toEqual(["j1", "j2"]);
    await ready();
    expect(host.posted.at(-1)).toMatchObject({ type: "tab", luggage: { jobs: [first, second] } });
    host.closeByUser("w1");
    for (const pass of [...timers]) pass();
    expect(elsewhere).toEqual([]);
  });

  it("does not take a tab back whose window goes on with it, as this one was busy", async () => {
    const { host, said, clock, shown } = app();
    await shown();
    clock.now = 10;
    host.say({ type: "attach", windowId: "w1", tab: tabOf("last"), luggage: NO_LUGGAGE, until: 9 });
    expect([said, host.openWindows]).toEqual([[], ["w1"]]);
  });

  it("goes on with a tab that no window shows yet when the browser brings the app's window back", async () => {
    const { host, said, windows, ready, carried } = app();
    windows.detach("t1");
    await ready();
    host.leave();
    expect([said, carried]).toEqual([[["returned"]], ["pack t1", "stay t1"]]);
  });
});
