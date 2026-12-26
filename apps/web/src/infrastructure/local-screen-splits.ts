import type { ScreenSplits } from "@fdash-app/web-core";
import { browserStorage, type KeyValueStorage } from "./local-device-settings.ts";

/** Key of the moved borders of described screens in `localStorage`. */
export const SCREEN_SPLITS_KEY = "fdash.screenSplits";

/** `ScreenSplits` in the browser's `localStorage`: one object with the share of each screen whose border was moved. */
export function localScreenSplits(storage: KeyValueStorage | null = browserStorage()): ScreenSplits {
  let splits = read(storage);
  return {
    get: (screen) => splits.get(screen),
    set(screen, share) {
      // Another window may have moved the border of another screen since.
      splits = new Map([...splits, ...read(storage)]);
      if (share === undefined) splits.delete(screen);
      else splits.set(screen, share);
      try {
        storage?.setItem(SCREEN_SPLITS_KEY, JSON.stringify(Object.fromEntries(splits)));
      } catch {
        // Full or blocked storage: kept in memory for this page.
      }
    },
  };
}

function read(storage: KeyValueStorage | null): Map<string, number> {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(SCREEN_SPLITS_KEY) ?? "{}");
    if (typeof stored !== "object" || stored === null) return new Map();
    return new Map(Object.entries(stored).filter((entry): entry is [string, number] => isShare(entry[1])));
  } catch {
    return new Map();
  }
}

const isShare = (value: unknown) => typeof value === "number" && value >= 0 && value <= 100;
