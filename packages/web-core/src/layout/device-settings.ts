/**
 * The settings the layout, the mouse and dragging follow. They are the user's settings on the server, as they hold on
 * this device (ADR-0053); two values beside them are the state of this device's windows and stay in the browser
 * ({@link DeviceState}).
 */
import type { UserSettingsDto } from "@fdash-app/contracts";
import type { MouseSettings } from "../listing/pointer-policy.ts";
import { changedSettings, fieldsOf, type SettingField } from "../settings/setting-field.ts";
import type { UserSettingsPatch } from "../settings/settings-sets.ts";
import { DEFAULT_DEVICE_STATE, type DeviceState } from "./device-state.ts";

/** Where a tab created by swiping past the last tab starts. */
export type NewTabStart = UserSettingsDto["newTabStart"];

/**
 * Room the touch UI takes (brief 11.7 item 11, owner decision 2026-12-20): `compact` (36 px rows,
 * the default) or `comfortable` (44 px rows, larger icons). Fine input keeps the desktop sizes.
 */
export type DensitySetting = UserSettingsDto["density"];

/** The user's settings among {@link DeviceSettings}. */
type LayoutSettings = Readonly<
  Pick<
    UserSettingsDto,
    | "layout"
    | "input"
    | "newTabStart"
    | "density"
    | "mouseSelection"
    | "rightButton"
    | "touchDrop"
    | "modules"
  >
>;

/** The settings above as they hold on this device, together with its state. */
export interface DeviceSettings extends LayoutSettings, DeviceState {}

export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
  layout: "auto",
  input: "auto",
  newTabStart: "currentFolder",
  density: "compact",
  mouseSelection: "totalCommander",
  rightButton: "marks",
  touchDrop: "ask",
  ...DEFAULT_DEVICE_STATE,
  modules: {},
};

const device = fieldsOf<DeviceSettings>();

/** Settings of this device (brief 11.3), in the dialog's order after the modules' own. */
export const DEVICE_SETTING_FIELDS: readonly SettingField<DeviceSettings>[] = [
  device.choice("layout", "settings.layout", [
    { value: "auto", textKey: "settings.layoutAuto" },
    { value: "single", textKey: "settings.layoutSingle" },
    { value: "dual", textKey: "settings.layoutDual" },
  ]),
  device.choice("input", "settings.input", [
    { value: "auto", textKey: "settings.inputAuto" },
    { value: "touch", textKey: "settings.inputTouch" },
    { value: "mouse", textKey: "settings.inputMouse" },
  ]),
  device.choice("density", "settings.density", [
    { value: "compact", textKey: "settings.densityCompact" },
    { value: "comfortable", textKey: "settings.densityComfortable" },
  ]),
  device.choice("mouseSelection", "settings.mouseSelection", [
    { value: "totalCommander", textKey: "settings.mouseTotalCommander" },
    { value: "standard", textKey: "settings.mouseStandard" },
  ]),
  // Total Commander mode only: shown but disabled in Standard, so the dialog does not shift.
  device.choice(
    "rightButton",
    "settings.rightButton",
    [
      { value: "marks", textKey: "settings.rightButtonMarks" },
      { value: "menu", textKey: "settings.rightButtonMenu" },
    ],
    (values) => values.mouseSelection !== "totalCommander",
  ),
  device.choice("newTabStart", "settings.newTabStart", [
    { value: "currentFolder", textKey: "settings.newTabCurrent" },
    { value: "homeRoot", textKey: "settings.newTabHome" },
  ]),
  device.choice("touchDrop", "settings.touchDrop", [
    { value: "ask", textKey: "settings.touchDropAsk" },
    { value: "copy", textKey: "settings.touchDropCopy" },
    { value: "move", textKey: "settings.touchDropMove" },
  ]),
];

/** The settings the mouse pointer policy reads. */
export function mouseSettings(
  settings: Pick<DeviceSettings, "mouseSelection" | "rightButton">,
): MouseSettings {
  return { selection: settings.mouseSelection, rightButton: settings.rightButton };
}

/** The part of the user's settings the layout follows, with the state of this device. */
export function deviceSettingsOf(settings: UserSettingsDto, state: DeviceState): DeviceSettings {
  const { layout, input, newTabStart, density, mouseSelection, rightButton, touchDrop, modules } = settings;
  return {
    ...{ layout, input, newTabStart, density, mouseSelection, rightButton, touchDrop, modules },
    split: state.split,
    lastTouchDrop: state.lastTouchDrop,
  };
}

/** What changed among the user's settings from one to the other, to send to the core. */
export function deviceSettingsPatch(shown: DeviceSettings, edited: DeviceSettings): UserSettingsPatch {
  const modules = Object.entries(edited.modules).filter(([name, value]) => shown.modules[name] !== value);
  return {
    ...(changedSettings(DEVICE_SETTING_FIELDS, shown, edited) as UserSettingsPatch),
    ...(modules.length === 0 ? {} : { modules: Object.fromEntries(modules) }),
  };
}
