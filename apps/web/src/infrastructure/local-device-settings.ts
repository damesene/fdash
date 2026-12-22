import type { DeviceSettingsStore, StoredDeviceSettings } from "@fdash-app/web-core";

/** Key of the device settings in `localStorage`. */
export const DEVICE_SETTINGS_KEY = "fdash.deviceSettings";

/** The part of `Storage` the store uses. */
export type KeyValueStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * `DeviceSettingsStore` in the browser's `localStorage` (brief 11.3: stored per device). Reading
 * never fails: storage that is blocked, or a value that is not JSON, reads as nothing and the
 * defaults apply; a write that is refused is dropped (the setting then lasts for this page only).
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
    save(settings: StoredDeviceSettings) {
      memory = settings;
      try {
        storage?.setItem(DEVICE_SETTINGS_KEY, JSON.stringify(settings));
      } catch {
        // Full or blocked storage: kept in memory for this page.
      }
    },
  };
}

/** The page's `localStorage`, or `null` where the browser blocks it. */
export function browserStorage(): KeyValueStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
