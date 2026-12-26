import type { AppToDetached, DetachedTab, DetachedToApp } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { DetachedTabWindow, OWNER_LIMIT_MS, TAB_LIMIT_MS, TAKEN_LATE_MS } from "./detached-tab-window.ts";
import { NO_LUGGAGE } from "./tab-carrier.ts";

const TAB: DetachedTab = { kind: "viewer", dataVersion: 2, data: "here" };

function open() {
  const posted: DetachedToApp["type"][] = [];
  const sent: DetachedToApp[] = [];
  const clock = { now: 0 };
  const seen: unknown[] = [];
  let hear: ((message: AppToDetached) => void) | undefined;
  let timer: { readonly action: () => void; readonly delayMs: number } | undefined;
  const window = new DetachedTabWindow({
    link: {
      windowId: "w1",
      post: (message) => {
        posted.push(message.type);
        sent.push(message);
      },
      onMessage: (listener) => {
        hear = listener;
        return () => {
          hear = undefined;
        };
      },
      close: () => seen.push("closed"),
    },
    show: (tab) => seen.push(tab.data),
    notice: (notice) => seen.push(notice),
    now: () => clock.now,
    later: (action, delayMs) => {
      const mine = { action, delayMs };
      timer = mine;
      return () => {
        if (timer === mine) timer = undefined;
      };
    },
  });
  /** The time the window waits for passes; returns how long that was. */
  const pass = () => {
    const due = timer;
    timer = undefined;
    due?.action();
    return due?.delayMs;
  };
  return { window, posted, sent, clock, seen, pass, say: (message: AppToDetached) => hear?.(message) };
}

describe("DetachedTabWindow", () => {
  it("asks for its tab and shows it once", () => {
    const { posted, seen, say, pass } = open();
    expect(posted).toEqual(["ready"]);
    say({ type: "tab", windowId: "w1", tab: TAB, luggage: NO_LUGGAGE, until: 9 });
    say({ type: "tab", windowId: "w1", tab: TAB, luggage: NO_LUGGAGE, until: 9 });
    expect([seen, pass()]).toEqual([["here"], undefined]);
  });

  it("says that nobody has a tab for it, and then closes", () => {
    const { seen, pass } = open();
    expect([pass(), pass(), seen]).toEqual([OWNER_LIMIT_MS, TAB_LIMIT_MS, ["empty", "closed"]]);
  });

  it("waits longer for a tab whose plugin still answers", () => {
    const { seen, say, pass } = open();
    say({ type: "soon", windowId: "w1" });
    expect([pass(), seen]).toEqual([TAB_LIMIT_MS, ["empty"]]);
  });

  it("still takes a tab that comes late", () => {
    const { seen, say, pass } = open();
    pass();
    say({ type: "tab", windowId: "w1", tab: TAB, luggage: NO_LUGGAGE, until: 9 });
    expect([pass(), seen]).toEqual([undefined, ["empty", "here"]]);
  });

  it("closes at the word of a new app's window only when its own is gone", () => {
    const { posted, seen, say, pass } = open();
    say({ type: "tab", windowId: "w1", tab: TAB, luggage: NO_LUGGAGE, until: 9 });
    say({ type: "close", windowId: "w1" });
    expect(posted).toEqual(["ready", "ready"]);
    say({ type: "tab", windowId: "w1", tab: TAB, luggage: NO_LUGGAGE, until: 9 });
    expect([pass(), seen]).toEqual([undefined, ["here"]]);
    say({ type: "close", windowId: "w1" });
    expect([pass(), seen]).toEqual([OWNER_LIMIT_MS, ["here", "closed"]]);
  });

  it("says why the tab did not go back", () => {
    const { window, seen, say, pass } = open();
    say({ type: "tab", windowId: "w1", tab: TAB, luggage: NO_LUGGAGE, until: 9 });
    window.attach(TAB, NO_LUGGAGE);
    say({ type: "full", windowId: "w1" });
    expect(pass()).toBeUndefined();
    window.attach(TAB, NO_LUGGAGE);
    pass();
    expect(seen).toEqual(["here", "full", "alone"]);
  });

  it("passes over a tab that comes after the app's window kept it", () => {
    const { seen, say, clock } = open();
    clock.now = 10;
    say({ type: "tab", windowId: "w1", tab: TAB, luggage: NO_LUGGAGE, until: 9 });
    expect(seen).toEqual([]);
  });

  it("goes on with its tab only when the app's window cannot take it any more", () => {
    const { window, sent, clock, say, pass } = open();
    say({ type: "tab", windowId: "w1", tab: TAB, luggage: NO_LUGGAGE, until: 9 });
    clock.now = 500;
    window.attach(TAB, NO_LUGGAGE);
    expect(sent.at(-1)).toMatchObject({ type: "attach", until: 500 + OWNER_LIMIT_MS });
    expect(pass()).toBe(OWNER_LIMIT_MS + TAKEN_LATE_MS);
  });
});
