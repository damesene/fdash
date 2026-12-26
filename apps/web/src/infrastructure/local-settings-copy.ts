import type { SettingsCopyStore } from "@fdash-app/web-core";
import { browserStorage, type KeyValueStorage } from "./browser-storage.ts";

/** Key of the copy of the user's settings in `localStorage`. */
export const SETTINGS_COPY_KEY = "fdash.settings";
/** Where the theme was kept before the copy had it. */
const OLD_THEME_KEY = "fdash.theme";

/** `SettingsCopyStore` in the browser's `localStorage`; blocked storage has no copy and keeps none. */
export function localSettingsCopy(
  storage: (KeyValueStorage & Pick<Storage, "removeItem">) | null = browserStorage(),
): SettingsCopyStore {
  return {
    load() {
      try {
        const text = storage?.getItem(SETTINGS_COPY_KEY) ?? null;
        return text === null ? undefined : (JSON.parse(text) as unknown);
      } catch {
        return undefined;
      }
    },
    save(copy) {
      try {
        storage?.setItem(SETTINGS_COPY_KEY, JSON.stringify(copy));
        storage?.removeItem(OLD_THEME_KEY);
      } catch {
        // Full or blocked storage: the next start has the defaults until the core answers.
      }
    },
  };
}
