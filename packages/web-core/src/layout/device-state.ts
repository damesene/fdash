import { SPLIT_DEFAULT } from "./split.ts";

/**
 * What this device remembers of its windows. No settings (ADR-0053): the browser keeps it, through the
 * `DeviceSettingsStore` port (`ports/`).
 */
export interface DeviceState {
  /** The left panel's share of the dual layout's width in percent (the splitter, `split.ts`). */
  readonly split: number;
  /** The choice made in the last drop menu, highlighted as the default the next time. */
  readonly lastTouchDrop: "copy" | "move";
}

export const DEFAULT_DEVICE_STATE: DeviceState = { split: SPLIT_DEFAULT, lastTouchDrop: "copy" };

/**
 * Version of the stored form. Up to version 9 the settings now on the server were in it too
 * (`old-device-settings.ts`); 10 has the state alone.
 */
export const DEVICE_STATE_SCHEMA_VERSION = 10;

/** The stored form (plain JSON). */
export type StoredDeviceState = DeviceState & { readonly schemaVersion: number };

/** The form to store. Settings of an older version that nobody took over yet stay beside the state. */
export function encodeDeviceState(state: DeviceState, stored?: unknown): StoredDeviceState {
  const { split, lastTouchDrop } = state;
  return hasOldSettings(stored)
    ? { ...stored, split, lastTouchDrop }
    : { schemaVersion: DEVICE_STATE_SCHEMA_VERSION, split, lastTouchDrop };
}

/** Whether a stored form is of a version that had settings. */
export function hasOldSettings(stored: unknown): stored is { readonly schemaVersion: number } {
  const version = versionOf(stored);
  return version !== undefined && version < DEVICE_STATE_SCHEMA_VERSION;
}

/**
 * Reads the stored state. It is a convenience, so reading never fails: a field that is missing or unknown is its
 * default, and so is all of a version this code does not know.
 */
export function decodeDeviceState(stored: unknown): DeviceState {
  if (versionOf(stored) === undefined) return DEFAULT_DEVICE_STATE;
  const { split, lastTouchDrop } = stored as Readonly<Record<keyof DeviceState, unknown>>;
  return {
    split: percent(split, DEFAULT_DEVICE_STATE.split),
    lastTouchDrop:
      lastTouchDrop === "copy" || lastTouchDrop === "move"
        ? lastTouchDrop
        : DEFAULT_DEVICE_STATE.lastTouchDrop,
  };
}

/** The version of a stored form this code reads. */
function versionOf(stored: unknown): number | undefined {
  if (typeof stored !== "object" || stored === null) return undefined;
  const { schemaVersion } = stored as { readonly schemaVersion?: unknown };
  return typeof schemaVersion === "number" &&
    Number.isInteger(schemaVersion) &&
    schemaVersion >= 1 &&
    schemaVersion <= DEVICE_STATE_SCHEMA_VERSION
    ? schemaVersion
    : undefined;
}

/** A share in percent (0 to 100); the layout clamps it to the window's width when it shows it. */
function percent(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : fallback;
}
