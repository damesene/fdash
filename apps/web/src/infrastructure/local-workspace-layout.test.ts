import { createWorkspace, DEFAULT_TAB_DEFAULTS, encodeWorkspaceLayout } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import type { KeyValueStorage } from "./local-device-settings.ts";
import {
  localWorkspaceLayout,
  type SaveTiming,
  WORKSPACE_LAYOUT_KEY,
  WORKSPACE_SAVE_DELAY_MS,
} from "./local-workspace-layout.ts";

function memoryStorage(): KeyValueStorage & { readonly items: Map<string, string>; writes: number } {
  const items = new Map<string, string>();
  const storage = {
    items,
    writes: 0,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.writes += 1;
      items.set(key, value);
    },
  };
  return storage;
}

function manualTiming() {
  const timers: { run: () => void; delayMs: number; cancelled: boolean }[] = [];
  let leave: () => void = () => undefined;
  const timing: SaveTiming = {
    later(write, delayMs) {
      const timer = { run: write, delayMs, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    onLeave(write) {
      leave = write;
    },
  };
  return {
    timing,
    elapse: () => {
      for (const timer of timers.splice(0)) if (!timer.cancelled) timer.run();
    },
    leave: () => leave(),
    timers,
  };
}

const layout = (activePanel: 0 | 1) =>
  encodeWorkspaceLayout(
    { ...createWorkspace({ panels: ["l", "r"], tabs: ["a", "b"] }), activePanel },
    DEFAULT_TAB_DEFAULTS,
  );

describe("localWorkspaceLayout", () => {
  it("writes only the latest workspace after a pause and reads it back", () => {
    const storage = memoryStorage();
    const clock = manualTiming();
    const store = localWorkspaceLayout(storage, clock.timing);
    store.save(layout(0));
    store.save(layout(1));
    expect(storage.writes).toBe(0);
    expect(clock.timers.map((timer) => timer.delayMs)).toEqual([
      WORKSPACE_SAVE_DELAY_MS,
      WORKSPACE_SAVE_DELAY_MS,
    ]);
    clock.elapse();
    expect(storage.writes).toBe(1);
    expect(store.load()).toEqual(layout(1));
  });

  it("writes at once when the page is left, and not again afterwards", () => {
    const storage = memoryStorage();
    const clock = manualTiming();
    const store = localWorkspaceLayout(storage, clock.timing);
    store.save(layout(1));
    clock.leave();
    expect(JSON.parse(storage.items.get(WORKSPACE_LAYOUT_KEY) ?? "")).toEqual(layout(1));
    clock.elapse();
    clock.leave();
    expect(storage.writes).toBe(1);
  });

  it("reads nothing from blocked storage or a value that is not JSON, and drops refused writes", () => {
    const storage = memoryStorage();
    storage.items.set(WORKSPACE_LAYOUT_KEY, "{not json");
    expect(localWorkspaceLayout(storage, manualTiming().timing).load()).toBeUndefined();
    const refusing: KeyValueStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    const clock = manualTiming();
    const store = localWorkspaceLayout(refusing, clock.timing);
    store.save(layout(0));
    expect(() => clock.elapse()).not.toThrow();
    expect(store.load()).toBeUndefined();
    expect(localWorkspaceLayout(null, manualTiming().timing).load()).toBeUndefined();
  });
});
