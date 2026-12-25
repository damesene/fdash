import type { ThemeSetting } from "@fdash-app/web-core";
import { browserStorage, type KeyValueStorage } from "./local-device-settings.ts";

/** Key of the theme this device showed last, in `localStorage`. */
export const START_THEME_KEY = "fdash.theme";

/** The page's root element, as far as the theme needs it. */
type ThemedRoot = Pick<Element, "setAttribute" | "removeAttribute">;

/**
 * Gives the page the theme shown here last, before its first paint: the settings that name it come from
 * the core only later, and until then a dark fdash on a light system would be white. The entries call
 * it as they start, which the built page waits for (`blocking="render"`, `vite.config.ts`).
 */
export function applyStartTheme(
  root: ThemedRoot = document.documentElement,
  storage: KeyValueStorage | null = browserStorage(),
): void {
  try {
    const stored = storage?.getItem(START_THEME_KEY);
    if (stored === "light" || stored === "dark") showTheme(root, stored);
  } catch {
    // Blocked storage: the page starts in the system's theme.
  }
}

/** Shows `theme` around the app too and keeps it for the next start. */
export function rememberTheme(
  theme: ThemeSetting,
  root: ThemedRoot = document.documentElement,
  storage: KeyValueStorage | null = browserStorage(),
): void {
  showTheme(root, theme);
  try {
    storage?.setItem(START_THEME_KEY, theme);
  } catch {
    // Full or blocked storage: the next start has the system's theme.
  }
}

function showTheme(root: ThemedRoot, theme: ThemeSetting): void {
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}
