import type { DeviceSettingsStore, StoredDeviceState } from "@fdash-app/web-core";
import { browserStorage, type KeyValueStorage } from "./browser-storage.ts";

/** Key of the device's state in `localStorage`; named after the settings that were there before too. */
export const DEVICE_SETTINGS_KEY = "fdash.deviceSettings";

/**
 * `DeviceSettingsStore` in the browser's `localStorage` . Reading
 * never fails: storage that is blocked, or a value that is not JSON, reads as nothing and the
 * defaults apply; a write that is refused is dropped (the state then lasts for this page only).
 */
export function localDeviceSettings(storage: KeyValueStorage | null = browserStorage()): DeviceSettingsStore {
  let memory: unknown;
  return {
    load() {
      if (storage === null) return memory;
      try {
        const text = storage.getItem(DEVICE_SETTINGS_KEY);
        return text === null ? undefined : (JSON.parse(text) as unknown);
      } catch {
        return memory;
      }
    },
    save(state: StoredDeviceState) {
      memory = state;
      try {
        storage?.setItem(DEVICE_SETTINGS_KEY, JSON.stringify(state));
      } catch {
        // Full or blocked storage: kept in memory for this page.
      }
    },
  };
}
