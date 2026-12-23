import { APP_URL } from "./app-url.ts";

/**
 * The web permissions the desktop app grants (M6-6): Electron grants every request by default
 * (camera, microphone, geolocation, notifications, HID, serial, USB, ...), unlike a browser, so
 * the main process denies all but what fdash uses, and only to the app's own page:
 *
 * - `clipboard-sanitized-write`: "Copy path" and the other copy commands write text with
 *   `navigator.clipboard.writeText` (`apps/web/src/infrastructure/browser-platform.ts`).
 *
 * Plugin pages (sandboxed frames inside the app page) get nothing.
 */
export const GRANTED_PERMISSIONS: ReadonlySet<string> = new Set(["clipboard-sanitized-write"]);

export interface PermissionAsk {
  readonly permission: string;
  /** The URL of the frame that asks. */
  readonly requestingUrl: string;
  /** Whether that frame is the window's main frame (the app page, not a plugin page). */
  readonly isMainFrame: boolean;
}

/** Whether a permission request or check is granted. */
export function permissionGranted(ask: PermissionAsk): boolean {
  return ask.isMainFrame && ask.requestingUrl.startsWith(APP_URL) && GRANTED_PERMISSIONS.has(ask.permission);
}
