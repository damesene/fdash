import type { WebContents, WebFrameMain } from "electron";
import { APP_URL } from "./app-window.ts";

/** The colours a page may set for the window buttons: exactly two `#rrggbb` values. */
export function windowControlsColors(value: unknown): { color: string; symbolColor: string } | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { color, symbolColor } = value as { color?: unknown; symbolColor?: unknown };
  const hex = /^#[0-9a-f]{6}$/i;
  return typeof color === "string" &&
    typeof symbolColor === "string" &&
    hex.test(color) &&
    hex.test(symbolColor)
    ? { color, symbolColor }
    : undefined;
}

/**
 * Whether an IPC message comes from the app's own page: the window's main frame on `fdash://app/`
 * (never a plugin page's frame, which has no preload bridge anyway).
 */
export function isAppFrame(frame: WebFrameMain | null, contents: WebContents): boolean {
  return frame !== null && frame === contents.mainFrame && frame.url.startsWith(APP_URL);
}
