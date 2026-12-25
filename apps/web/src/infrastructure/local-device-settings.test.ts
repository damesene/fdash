import { DEFAULT_DEVICE_SETTINGS, decodeDeviceSettings, encodeDeviceSettings } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { DEVICE_SETTINGS_KEY, type KeyValueStorage, localDeviceSettings } from "./local-device-settings.ts";

function memoryStorage(): KeyValueStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
}

describe("localDeviceSettings", () => {
  it("stores the settings as versioned JSON and reads them back", () => {
    const storage = memoryStorage();
    const settings = {
      layout: "single",
      input: "touch",
      newTabStart: "homeRoot",
      density: "comfortable",
      mouseSelection: "standard",
      rightButton: "menu",
      split: 40,
      touchDrop: "copy",
      lastTouchDrop: "move",
      viewerFullWindow: true,
      modules: { "some-module.someSetting": false },
    } as const;
    localDeviceSettings(storage).save(encodeDeviceSettings(settings));
    expect(JSON.parse(storage.items.get(DEVICE_SETTINGS_KEY) ?? "")).toEqual({
      schemaVersion: 8,
      ...settings,
    });
    expect(decodeDeviceSettings(localDeviceSettings(storage).load())).toEqual(settings);
  });

  it("reads nothing from a value that is not JSON, so the defaults apply", () => {
    const storage = memoryStorage();
    storage.items.set(DEVICE_SETTINGS_KEY, "{not json");
    expect(decodeDeviceSettings(localDeviceSettings(storage).load())).toEqual(DEFAULT_DEVICE_SETTINGS);
  });

  it("keeps the settings in memory when the storage refuses them", () => {
    const refusing: KeyValueStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    const store = localDeviceSettings(refusing);
    const stored = encodeDeviceSettings({ ...DEFAULT_DEVICE_SETTINGS, layout: "dual" });
    store.save(stored);
    expect(store.load()).toEqual(stored);
    const none = localDeviceSettings(null);
    none.save(stored);
    expect(none.load()).toEqual(stored);
  });
});
