import type { DeviceStateStore, StoredDeviceState } from "@fdash-app/web-core";
import { browserStorage, type KeyValueStorage } from "./browser-storage.ts";

/** Key of the device's state in `localStorage`; named after the settings that were there before too. */
export const DEVICE_STATE_KEY = "fdash.deviceSettings";
/** Key of the mark that the settings from before have gone to the server; an fdash from before does not know it. */
const SETTINGS_TAKEN_OVER_KEY = "fdash.settingsTakenOver";

/**
 * `DeviceStateStore` in the browser's `localStorage`. Reading never fails: storage that is blocked, or a value that is not JSON, reads as nothing and the
 * defaults apply; a write that is refused is dropped (the state then lasts for this page only).
 */
export function localDeviceState(storage: KeyValueStorage | null = browserStorage()): DeviceStateStore {
  let memory: unknown;
  let takenOver = false;
  return {
    load() {
      if (storage === null) return memory;
      try {
        const text = storage.getItem(DEVICE_STATE_KEY);
        return text === null ? undefined : (JSON.parse(text) as unknown);
      } catch {
        return memory;
      }
    },
    save(state: StoredDeviceState) {
      memory = state;
      try {
        storage?.setItem(DEVICE_STATE_KEY, JSON.stringify(state));
      } catch {
        // Full or blocked storage: kept in memory for this page.
      }
    },
    areSettingsTakenOver() {
      try {
        return takenOver || storage?.getItem(SETTINGS_TAKEN_OVER_KEY) === "true";
      } catch {
        return takenOver;
      }
    },
    rememberSettingsTakenOver() {
      takenOver = true;
      try {
        storage?.setItem(SETTINGS_TAKEN_OVER_KEY, "true");
      } catch {
        // Full or blocked storage: remembered for this page.
      }
    },
  };
}
