/** Layout and input policies, and the state of a device's windows. */
export {
  DEFAULT_DEVICE_STATE,
  type DeviceState,
  decodeDeviceState,
  encodeDeviceState,
  hasOldSettings,
  type StoredDeviceState,
  withScreenSplit,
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
export { settingsToTakeOver } from "./old-device-settings.ts";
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
