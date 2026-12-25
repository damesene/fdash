/** Layout and input policies, the settings they follow and the state of a device's windows. */
export {
  DEFAULT_DEVICE_SETTINGS,
  DEVICE_SETTING_FIELDS,
  type DensitySetting,
  type DeviceSettings,
  deviceSettingsOf,
  deviceSettingsPatch,
  mouseSettings,
  type NewTabStart,
} from "./device-settings.ts";
export {
  DEFAULT_DEVICE_STATE,
  type DeviceState,
  decodeDeviceState,
  encodeDeviceState,
  hasOldSettings,
  type StoredDeviceState,
} from "./device-state.ts";
export {
  DEFAULT_INPUT,
  DUAL_LAYOUT_ABOVE_PX,
  DUAL_LAYOUT_MIN_WIDTH_PX,
  decideInput,
  decideLayout,
  type InputMode,
  type InputOverride,
  type InputPolicyInput,
  type Layout,
  type LayoutInput,
  type LayoutOverride,
  needsTouchLayout,
  SINGLE_LAYOUT_BELOW_PX,
} from "./layout-policy.ts";
export {
  clampSplit,
  SPLIT_DEFAULT,
  type SplitKey,
  splitAfterKey,
  splitBounds,
  splitFromOffset,
  splitLabel,
} from "./split.ts";
export { tabsOnScreen } from "./tabs-on-screen.ts";
export { settingsToTakeOver } from "./old-device-settings.ts";
