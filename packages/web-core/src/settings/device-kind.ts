import type { SettingsSet } from "@fdash-app/contracts";

/**
 * What fdash runs on, as far as settings care (ADR-0053). Plugin pages get it as `device`; the core hears of it only
 * when the user's settings have a set for it.
 */
export type DeviceKind = "phone" | "computer";

/**
 * What is known of the device: whether a finger is its main pointer, and the size of the screen (not of the window) in
 * CSS pixels.
 */
export interface DeviceScreen {
  readonly touch: boolean;
  readonly width: number;
  readonly height: number;
}

/** A phone's screen is smaller than this on its shorter side. */
const PHONE_BELOW_PX = 600;

/**
 * A tablet, a small window and a notebook with a touch screen (its main pointer is the mouse) are computers; turning a
 * phone changes nothing, unfolding one does. The settings "Panels" and "Controls for" have no say, as they may differ
 * between the two themselves.
 */
export function deviceKind({ touch, width, height }: DeviceScreen): DeviceKind {
  return touch && Math.min(width, height) < PHONE_BELOW_PX ? "phone" : "computer";
}

/** The set of settings made for this kind of device; `undefined` where Everywhere holds. */
export function settingsSetOf(kind: DeviceKind): SettingsSet | undefined {
  return kind === "phone" ? "phone" : undefined;
}
