import { describe, expect, it } from "vitest";
import { BrowserNavigationHistory, type HistoryWindow } from "./browser-navigation-history.ts";

/** A window whose history records the calls and lets the test send `popstate`. */
function fakeWindow(pathname: string, search = "") {
  const calls: unknown[][] = [];
  const listeners = new Set<(event: PopStateEvent) => void>();
  const location = { pathname, search, hash: "" };
  const window: HistoryWindow = {
    history: {
      state: { stored: true },
      pushState: (...args: unknown[]) => void calls.push(["push", ...args]),
      replaceState: (...args: unknown[]) => void calls.push(["replace", ...args]),
      go: (delta?: number) => void calls.push(["go", delta]),
    },
    location,
    addEventListener: (_type, listener) => void listeners.add(listener),
    removeEventListener: (_type, listener) => void listeners.delete(listener),
  };
  return { window, calls, listeners, location };
}

describe("BrowserNavigationHistory", () => {
  it("reads the current address and state", () => {
    const fake = fakeWindow("/", "?path=/media/Deep%201");
    expect(new BrowserNavigationHistory(fake.window, "x").current()).toEqual({
      address: "/?path=/media/Deep%201",
      state: { stored: true },
    });
  });

  it("pushes and replaces entries; replacing keeps other parameters and the fragment", () => {
    const fake = fakeWindow("/", "?share=7&path=/old");
    fake.location.hash = "#x";
    const history = new BrowserNavigationHistory(fake.window, "x");
    history.push("/?path=/work", { a: 1 });
    history.replace("/?path=/work/a%20b", { b: 2 });
    history.replace("/", { c: 3 });
    // The page's own address, as the timeline starts with it, adds no second copy of a parameter.
    history.replace("/?share=7", { d: 4 });
    history.go(-1);
    expect(fake.calls).toEqual([
      ["push", { a: 1 }, "", "/?path=/work"],
      ["replace", { b: 2 }, "", "/?path=/work/a%20b&share=7#x"],
      ["replace", { c: 3 }, "", "/?share=7#x"],
      ["replace", { d: 4 }, "", "/?share=7#x"],
      ["go", -1],
    ]);
  });

  it("reports every popstate with the address shown, until stopped", () => {
    const fake = fakeWindow("/");
    const history = new BrowserNavigationHistory(fake.window, "x");
    const seen: unknown[] = [];
    const stop = history.onPop((entry) => seen.push(entry));
    fake.location.search = "?path=/work";
    for (const listener of fake.listeners) listener({ state: { s: 1 } } as PopStateEvent);
    stop();
    expect(fake.listeners.size).toBe(0);
    expect(seen).toEqual([{ address: "/?path=/work", state: { s: 1 } }]);
  });

  it("gives every page load its own id", () => {
    const fake = fakeWindow("/");
    expect(new BrowserNavigationHistory(fake.window).loadId).not.toBe(
      new BrowserNavigationHistory(fake.window).loadId,
    );
  });
});
