/**
 * Settings stored per device, not per user (brief 11.3, M4 plan): the layout and input overrides,
 * where a tab created from the phantom "New tab" page starts and how much room the touch UI takes. The browser keeps them through
 * the {@link DeviceSettingsStore} port; this module only defines the shape, the defaults and how a
 * stored value is read back.
 */
import type { MouseSelection } from "../listing/pointer-policy.ts";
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
  /** The left panel's share of the dual layout's width in percent (the splitter, `split.ts`). */
  readonly split: number;
}

export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
  layout: "auto",
  input: "auto",
  newTabStart: "currentFolder",
  density: "compact",
  mouseSelection: "totalCommander",
  split: SPLIT_DEFAULT,
};

/**
 * Version of the stored form; a change adds a migration in {@link decodeDeviceSettings}.
 * 1: layout, input, newTabStart. 2: adds density (version 1 reads as compact). 3: adds
 * mouseSelection and split (versions 1 and 2 read as Total Commander and 50 : 50).
 */
export const DEVICE_SETTINGS_SCHEMA_VERSION = 3;

/** The stored form of the settings (plain JSON). */
export interface StoredDeviceSettings extends DeviceSettings {
  readonly schemaVersion: typeof DEVICE_SETTINGS_SCHEMA_VERSION;
}

/**
 * Per-device storage of the settings (browser storage in the web app). Synchronous, because the
 * layout must be known before the first render; an implementation that cannot read returns
 * `undefined` and the defaults apply.
 */
export interface DeviceSettingsStore {
  load(): unknown;
  save(settings: StoredDeviceSettings): void;
}

export function encodeDeviceSettings(settings: DeviceSettings): StoredDeviceSettings {
  return { schemaVersion: DEVICE_SETTINGS_SCHEMA_VERSION, ...settings };
}

const LAYOUTS: readonly LayoutOverride[] = ["auto", "single", "dual"];
const INPUTS: readonly InputOverride[] = ["auto", "touch", "mouse"];
const STARTS: readonly NewTabStart[] = ["currentFolder", "homeRoot"];
const DENSITIES: readonly DensitySetting[] = ["compact", "comfortable"];
const MOUSE_SELECTIONS: readonly MouseSelection[] = ["totalCommander", "standard"];
/** Versions read: older ones get the defaults for the fields they did not have yet. */
const READABLE_VERSIONS: readonly unknown[] = [1, 2, DEVICE_SETTINGS_SCHEMA_VERSION];

/**
 * Reads stored settings. Device settings are a convenience, so reading never fails: in a version
 * this code reads, a field that is missing or unknown falls back to its default field by field; a
 * value of any other version (a newer fdash, no version at all) gives all the defaults.
 */
export function decodeDeviceSettings(stored: unknown): DeviceSettings {
  if (typeof stored !== "object" || stored === null) return DEFAULT_DEVICE_SETTINGS;
  const record = stored as Partial<Readonly<Record<keyof StoredDeviceSettings, unknown>>>;
  // Version 1 had no density, versions 1 and 2 no mouse selection and split: their other fields
  // read as before and the missing ones are the defaults.
  if (!READABLE_VERSIONS.includes(record.schemaVersion)) return DEFAULT_DEVICE_SETTINGS;
  return {
    layout: pick(LAYOUTS, record.layout, DEFAULT_DEVICE_SETTINGS.layout),
    input: pick(INPUTS, record.input, DEFAULT_DEVICE_SETTINGS.input),
    newTabStart: pick(STARTS, record.newTabStart, DEFAULT_DEVICE_SETTINGS.newTabStart),
    density: pick(DENSITIES, record.density, DEFAULT_DEVICE_SETTINGS.density),
    mouseSelection: pick(MOUSE_SELECTIONS, record.mouseSelection, DEFAULT_DEVICE_SETTINGS.mouseSelection),
    split: percent(record.split, DEFAULT_DEVICE_SETTINGS.split),
  };
}

function pick<T extends string>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.find((candidate) => candidate === value) ?? fallback;
}

/** A share in percent (0 to 100); the layout clamps it to the window's width when it shows it. */
function percent(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : fallback;
}
