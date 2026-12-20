/**
 * Settings stored per device, not per user (brief 11.3, M4 plan): the layout and input overrides
 * and where a tab created from the phantom "New tab" page starts. The browser keeps them through
 * the {@link DeviceSettingsStore} port; this module only defines the shape, the defaults and how a
 * stored value is read back.
 */
import type { InputOverride, LayoutOverride } from "./layout-policy.ts";

/** Where a tab created by swiping past the last tab starts. */
export type NewTabStart = "currentFolder" | "homeRoot";

export interface DeviceSettings {
  readonly layout: LayoutOverride;
  readonly input: InputOverride;
  readonly newTabStart: NewTabStart;
}

export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
  layout: "auto",
  input: "auto",
  newTabStart: "currentFolder",
};

/** Version of the stored form; a change adds a migration in {@link decodeDeviceSettings}. */
export const DEVICE_SETTINGS_SCHEMA_VERSION = 1;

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

/**
 * Reads stored settings. Device settings are a convenience, so a value that is missing, unknown
 * or from a newer version falls back to its default field by field instead of failing.
 */
export function decodeDeviceSettings(stored: unknown): DeviceSettings {
  if (typeof stored !== "object" || stored === null) return DEFAULT_DEVICE_SETTINGS;
  const record = stored as Partial<Readonly<Record<keyof StoredDeviceSettings, unknown>>>;
  if (record.schemaVersion !== DEVICE_SETTINGS_SCHEMA_VERSION) return DEFAULT_DEVICE_SETTINGS;
  return {
    layout: pick(LAYOUTS, record.layout, DEFAULT_DEVICE_SETTINGS.layout),
    input: pick(INPUTS, record.input, DEFAULT_DEVICE_SETTINGS.input),
    newTabStart: pick(STARTS, record.newTabStart, DEFAULT_DEVICE_SETTINGS.newTabStart),
  };
}

function pick<T extends string>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.find((candidate) => candidate === value) ?? fallback;
}
