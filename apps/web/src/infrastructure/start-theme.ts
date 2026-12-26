import {
  type DeviceScreen,
  decodeSettingsCopy,
  deviceKind,
  effectiveValues,
  type SettingsCopyStore,
  type ThemeSetting,
} from "@fdash-app/web-core";

/** The page's root element, as far as the theme needs it. */
type ThemedRoot = Pick<Element, "setAttribute" | "removeAttribute">;

/**
 * Gives the page the theme of the settings known here from the last time, before its first paint: the core names it
 * only later, and until then a dark fdash on a light system would be white. The entries call
 * it as they start, which the built page waits for (`blocking="render"`, `vite.config.ts`).
 */
export function applyStartTheme(
  copy: Pick<SettingsCopyStore, "load">,
  screen: DeviceScreen,
  root: ThemedRoot = document.documentElement,
): void {
  const stored = decodeSettingsCopy(copy.load());
  if (stored !== undefined) showTheme(effectiveValues(stored, deviceKind(screen)).theme, root);
}

/** Shows the theme on the whole page, also around the app. */
export function showTheme(theme: ThemeSetting, root: ThemedRoot = document.documentElement): void {
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}
