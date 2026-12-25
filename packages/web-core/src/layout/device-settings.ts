/**
 * Settings stored per device, not per user (brief 11.3, M4 plan): the layout and input overrides,
 * where a tab created from the phantom "New tab" page starts and how much room the touch UI takes. The browser keeps them through
 * the `DeviceSettingsStore` port (`ports/`); this module only defines the shape, the defaults and how a
 * stored value is read back.
 */
import type { MouseSelection, MouseSettings, RightButton } from "../listing/pointer-policy.ts";
import { fieldsOf, type SettingField } from "../settings/setting-field.ts";
import type { TouchDropSetting } from "../targets/drop-outcome.ts";
import type { InputOverride, LayoutOverride } from "./layout-policy.ts";
import { SPLIT_DEFAULT } from "./split.ts";

/** Where a tab created by swiping past the last tab starts. */
export type NewTabStart = "currentFolder" | "homeRoot";

/**
 * Room the touch UI takes (brief 11.7 item 11, owner decision 2026-12-20): `compact` (36 px rows,
 * the default) or `comfortable` (44 px rows, larger icons). Fine input keeps the desktop sizes.
 */
export type DensitySetting = "compact" | "comfortable";

export interface DeviceSettings {
  readonly layout: LayoutOverride;
  readonly input: InputOverride;
  readonly newTabStart: NewTabStart;
  readonly density: DensitySetting;
  /** How the mouse selects in file lists (owner decision 2026-12-20, `pointer-policy.ts`). */
  readonly mouseSelection: MouseSelection;
  /**
   * What the right button does in Total Commander mode (owner decision 2026-12-21,
   * `pointer-policy.ts`): marks with Ctrl opening the menu, or the reverse.
   */
  readonly rightButton: RightButton;
  /** The left panel's share of the dual layout's width in percent (the splitter, `split.ts`). */
  readonly split: number;
  /**
   * What a finger's drop of dragged items does (owner decision 2026-12-21, `drop-outcome.ts`):
   * ask in a menu at the drop point, or always copy, or always move.
   */
  readonly touchDrop: TouchDropSetting;
  /** The choice made in the last drop menu, highlighted as the default the next time. */
  readonly lastTouchDrop: "copy" | "move";
  /** The dual layout shows a viewer over the whole window (its Full window button), not in its panel. */
  readonly viewerFullWindow: boolean;
  /**
   * Feature modules' own settings of this device (ADR-0031), by `<module id>.<key>`: only values
   * the user changed; a missing one is the module's default (`moduleSetting`). Values of a module
   * that is switched off or removed are kept untouched.
   */
  readonly modules: Readonly<Record<string, boolean>>;
}

export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
  layout: "auto",
  input: "auto",
  newTabStart: "currentFolder",
  density: "compact",
  mouseSelection: "totalCommander",
  rightButton: "marks",
  split: SPLIT_DEFAULT,
  touchDrop: "ask",
  lastTouchDrop: "copy",
  viewerFullWindow: false,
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

/**
 * Version of the stored form; a change adds a migration in {@link decodeDeviceSettings}.
 * 1: layout, input, newTabStart. 2: adds density (version 1 reads as compact). 3: adds
 * mouseSelection and split (versions 1 and 2 read as Total Commander and 50 : 50). 4: adds
 * touchDrop and lastTouchDrop (older versions read as ask and copy). 5: adds rightButton (older
 * versions read as marks, the behaviour they had). 6: adds thumbnails. 7: replaces thumbnails by
 * the modules' settings (`modules`; version 6's thumbnails choice is not carried over, the stored
 * shapes exception until v1). 8: adds viewerFullWindow (older versions read as in the panel).
 */
export const DEVICE_SETTINGS_SCHEMA_VERSION = 8;

/** The stored form of the settings (plain JSON). */
export interface StoredDeviceSettings extends DeviceSettings {
  readonly schemaVersion: typeof DEVICE_SETTINGS_SCHEMA_VERSION;
}

/** The settings the mouse pointer policy reads. */
export function mouseSettings(settings: DeviceSettings): MouseSettings {
  return { selection: settings.mouseSelection, rightButton: settings.rightButton };
}

export function encodeDeviceSettings(settings: DeviceSettings): StoredDeviceSettings {
  return { schemaVersion: DEVICE_SETTINGS_SCHEMA_VERSION, ...settings };
}

const TRANSFER_MODES: readonly ("copy" | "move")[] = ["copy", "move"];
/** Versions read: older ones get the defaults for the fields they did not have yet. */
const READABLE_VERSIONS: readonly unknown[] = [1, 2, 3, 4, 5, 6, 7, DEVICE_SETTINGS_SCHEMA_VERSION];

/**
 * Reads stored settings. Device settings are a convenience, so reading never fails: in a version
 * this code reads, a field that is missing or unknown falls back to its default field by field; a
 * value of any other version (a newer fdash, no version at all) gives all the defaults.
 */
export function decodeDeviceSettings(stored: unknown): DeviceSettings {
  if (typeof stored !== "object" || stored === null) return DEFAULT_DEVICE_SETTINGS;
  const record = stored as Partial<Readonly<Record<keyof StoredDeviceSettings, unknown>>>;
  // Version 1 had no density, versions 1 and 2 no mouse selection and split, versions 1 to 3 no
  // touch drop, versions 1 to 4 no right button, versions 1 to 6 no module settings, versions 1 to 7 no full window: their other
  // fields read as before and the missing ones are the defaults.
  if (!READABLE_VERSIONS.includes(record.schemaVersion)) return DEFAULT_DEVICE_SETTINGS;
  // A choice the settings dialog offers reads by the same options (`DEVICE_SETTING_FIELDS`).
  const choices = Object.fromEntries(
    DEVICE_SETTING_FIELDS.flatMap((field) =>
      field.kind === "choice"
        ? [
            [
              field.key,
              pick(
                field.options.map((option) => option.value),
                record[field.key],
                DEFAULT_DEVICE_SETTINGS[field.key] as string,
              ),
            ],
          ]
        : [],
    ),
  );
  return {
    ...DEFAULT_DEVICE_SETTINGS,
    ...choices,
    split: percent(record.split, DEFAULT_DEVICE_SETTINGS.split),
    lastTouchDrop: pick(TRANSFER_MODES, record.lastTouchDrop, DEFAULT_DEVICE_SETTINGS.lastTouchDrop),
    viewerFullWindow: record.viewerFullWindow === true,
    modules: moduleValues(record.modules),
  };
}

/** The modules' values that are booleans under a `<module id>.<key>` name; the rest is dropped. */
function moduleValues(value: unknown): Readonly<Record<string, boolean>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, boolean] =>
        /^[a-z][a-z0-9-]*\.[A-Za-z0-9]+$/.test(entry[0]) && typeof entry[1] === "boolean",
    ),
  );
}

function pick<T extends string>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.find((candidate) => candidate === value) ?? fallback;
}

/** A share in percent (0 to 100); the layout clamps it to the window's width when it shows it. */
function percent(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : fallback;
}
