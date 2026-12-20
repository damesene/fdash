/**
 * Settings stored per device, not per user (brief 11.3, M4 plan): the layout and input overrides,
 * where a tab created from the phantom "New tab" page starts and how much room the touch UI takes. The browser keeps them through
 * the {@link DeviceSettingsStore} port; this module only defines the shape, the defaults and how a
 * stored value is read back.
 */
import type { InputOverride, LayoutOverride } from "./layout-policy.ts";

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
}

export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
  layout: "auto",
  input: "auto",
  newTabStart: "currentFolder",
  density: "compact",
};

/**
 * Version of the stored form; a change adds a migration in {@link decodeDeviceSettings}.
 * 1: layout, input, newTabStart. 2: adds density (version 1 reads as compact).
 */
export const DEVICE_SETTINGS_SCHEMA_VERSION = 2;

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

/**
 * Reads stored settings. Device settings are a convenience, so a value that is missing, unknown
 * or from a newer version falls back to its default field by field instead of failing.
 */
export function decodeDeviceSettings(stored: unknown): DeviceSettings {
  if (typeof stored !== "object" || stored === null) return DEFAULT_DEVICE_SETTINGS;
  const record = stored as Partial<Readonly<Record<keyof StoredDeviceSettings, unknown>>>;
  // Version 1 had no density: its other fields read as before and the density is the default.
  if (record.schemaVersion !== 1 && record.schemaVersion !== DEVICE_SETTINGS_SCHEMA_VERSION) {
    return DEFAULT_DEVICE_SETTINGS;
  }
  return {
    layout: pick(LAYOUTS, record.layout, DEFAULT_DEVICE_SETTINGS.layout),
    input: pick(INPUTS, record.input, DEFAULT_DEVICE_SETTINGS.input),
    newTabStart: pick(STARTS, record.newTabStart, DEFAULT_DEVICE_SETTINGS.newTabStart),
    density: pick(DENSITIES, record.density, DEFAULT_DEVICE_SETTINGS.density),
  };
}

function pick<T extends string>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.find((candidate) => candidate === value) ?? fallback;
}
