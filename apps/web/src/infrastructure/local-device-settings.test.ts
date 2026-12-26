import { DEFAULT_DEVICE_STATE, decodeDeviceState, encodeDeviceState } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import type { KeyValueStorage } from "./browser-storage.ts";
import { DEVICE_SETTINGS_KEY, localDeviceSettings } from "./local-device-settings.ts";

function memoryStorage(): KeyValueStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
}

describe("localDeviceSettings", () => {
  it("stores the state as versioned JSON and reads them back", () => {
    const storage = memoryStorage();
    const state = { split: 40, lastTouchDrop: "move" } as const;
    localDeviceSettings(storage).save(encodeDeviceState(state));
    expect(JSON.parse(storage.items.get(DEVICE_SETTINGS_KEY) ?? "")).toEqual({ schemaVersion: 10, ...state });
    expect(decodeDeviceState(localDeviceSettings(storage).load())).toEqual(state);
  });

  it("reads nothing from a value that is not JSON, so the defaults apply", () => {
    const storage = memoryStorage();
    storage.items.set(DEVICE_SETTINGS_KEY, "{not json");
    expect(decodeDeviceState(localDeviceSettings(storage).load())).toEqual(DEFAULT_DEVICE_STATE);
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
    const store = localDeviceSettings(refusing);
    const stored = encodeDeviceState({ ...DEFAULT_DEVICE_STATE, split: 30 });
    store.save(stored);
    expect(store.load()).toEqual(stored);
    const none = localDeviceSettings(null);
    none.save(stored);
    expect(none.load()).toEqual(stored);
  });
});
