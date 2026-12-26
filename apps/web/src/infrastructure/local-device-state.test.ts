import { DEFAULT_DEVICE_STATE, decodeDeviceState, encodeDeviceState } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import type { KeyValueStorage } from "./browser-storage.ts";
import { DEVICE_STATE_KEY, localDeviceState } from "./local-device-state.ts";

function memoryStorage(): KeyValueStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
}

describe("localDeviceState", () => {
  it("stores the state as versioned JSON and reads them back", () => {
    const storage = memoryStorage();
    const state = { split: 40, lastTouchDrop: "move", screenSplits: { "a:b": 30 } } as const;
    localDeviceState(storage).save(encodeDeviceState(state));
    expect(JSON.parse(storage.items.get(DEVICE_STATE_KEY) ?? "")).toEqual({ schemaVersion: 10, ...state });
    expect(decodeDeviceState(localDeviceState(storage).load())).toEqual(state);
  });

  it("reads nothing from a value that is not JSON, so the defaults apply", () => {
    const storage = memoryStorage();
    storage.items.set(DEVICE_STATE_KEY, "{not json");
    expect(decodeDeviceState(localDeviceState(storage).load())).toEqual(DEFAULT_DEVICE_STATE);
  });

  it("remembers apart from the state that the settings were taken over", () => {
    const storage = memoryStorage();
    expect(localDeviceState(storage).areSettingsTakenOver()).toBe(false);
    localDeviceState(storage).rememberSettingsTakenOver();
    storage.items.set(DEVICE_STATE_KEY, JSON.stringify({ schemaVersion: 9, layout: "dual" }));
    expect(localDeviceState(storage).areSettingsTakenOver()).toBe(true);
  });

  it("keeps the state in memory when the storage refuses them", () => {
    const refusing: KeyValueStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    const store = localDeviceState(refusing);
    const stored = encodeDeviceState({ ...DEFAULT_DEVICE_STATE, split: 30 });
    store.save(stored);
    expect(store.load()).toEqual(stored);
    expect(store.areSettingsTakenOver()).toBe(false);
    store.rememberSettingsTakenOver();
    expect(store.areSettingsTakenOver()).toBe(true);
    const none = localDeviceState(null);
    none.save(stored);
    expect(none.load()).toEqual(stored);
  });
});
