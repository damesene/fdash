import type { StoredDeviceState } from "../layout/device-state.ts";

/**
 * Where a device keeps the state of its windows (`DeviceState`; browser storage in the web app). Synchronous,
 * because the layout must be known before the first render; an implementation that cannot read
 * returns `undefined` and the defaults apply.
 */
export interface DeviceStateStore {
  load(): unknown;
  save(state: StoredDeviceState): void;
  /**
   * Whether the settings this device kept before they moved to the server were taken over (ADR-0053). Kept apart from
   * the state: a tab with an fdash from before may write its settings there again.
   */
  areSettingsTakenOver(): boolean;
  rememberSettingsTakenOver(): void;
}
