import type { StoredDeviceSettings } from "../layout/device-settings.ts";

/**
 * Per-device storage of the settings (brief 11.3; browser storage in the web app). Synchronous,
 * because the layout must be known before the first render; an implementation that cannot read
 * returns `undefined` and the defaults apply.
 */
export interface DeviceSettingsStore {
  load(): unknown;
  save(settings: StoredDeviceSettings): void;
}
