/** Layout and input policies and the device settings. */
export {
  DEFAULT_DEVICE_SETTINGS,
  DEVICE_SETTING_FIELDS,
  DEVICE_SETTINGS_SCHEMA_VERSION,
  type DensitySetting,
  type DeviceSettings,
  decodeDeviceSettings,
  encodeDeviceSettings,
  mouseSettings,
  type NewTabStart,
  type StoredDeviceSettings,
} from "./device-settings.ts";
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
