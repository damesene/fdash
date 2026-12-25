import type { StoredDeviceState } from "../layout/device-state.ts";

/**
 * Where a device keeps the state of its windows (`DeviceState`; browser storage in the web app). Synchronous,
 * because the layout must be known before the first render; an implementation that cannot read
 * returns `undefined` and the defaults apply.
 */
export interface DeviceSettingsStore {
  load(): unknown;
  save(state: StoredDeviceState): void;
}
