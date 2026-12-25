import { browserStorage, type KeyValueStorage } from "./local-device-settings.ts";

/** Key of the last size of a window with a detached tab, in `localStorage`. */
export const WINDOW_SIZE_KEY = "fdash.windowSize";

export interface WindowSize {
  readonly width: number;
  readonly height: number;
}

const DEFAULT_SIZE: WindowSize = { width: 1000, height: 720 };
/** The smallest side a window opens with: a size stored by a window squeezed by hand is no use. */
const MIN_SIDE = 320;

/** The size a new window opens with: the last one's on this device. */
export function lastWindowSize(storage: KeyValueStorage | null = browserStorage()): WindowSize {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(WINDOW_SIZE_KEY) ?? "null");
    if (typeof stored !== "object" || stored === null) return DEFAULT_SIZE;
    const { width, height } = stored as Partial<Record<keyof WindowSize, unknown>>;
    return usable(width) && usable(height) ? { width, height } : DEFAULT_SIZE;
  } catch {
    return DEFAULT_SIZE;
  }
}

export function rememberWindowSize(
  { width, height }: WindowSize,
  storage: KeyValueStorage | null = browserStorage(),
): void {
  try {
    storage?.setItem(WINDOW_SIZE_KEY, JSON.stringify({ width, height }));
  } catch {
    // Full or blocked storage: the next window has the default size.
  }
}

const usable = (side: unknown): side is number =>
  typeof side === "number" && Number.isInteger(side) && side >= MIN_SIDE;
