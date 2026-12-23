import { type DesktopWindowControls, DesktopWindowControlsSchema } from "@fdash-app/contracts";
import type { WebContents, WebFrameMain } from "electron";
import { APP_URL } from "./app-url.ts";

/** The colours a page may set for the window buttons (the contract's schema), else `undefined`. */
export function windowControlsColors(value: unknown): DesktopWindowControls | undefined {
  const parsed = DesktopWindowControlsSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Whether an IPC message comes from the app's own page: the window's main frame on `fdash://app/`
 * (never a plugin page's frame, which has no preload bridge anyway).
 */
export function isAppFrame(frame: WebFrameMain | null, contents: WebContents): boolean {
  return frame !== null && frame === contents.mainFrame && frame.url.startsWith(APP_URL);
}
