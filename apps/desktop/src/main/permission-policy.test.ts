import { describe, expect, it } from "vitest";
import { GRANTED_PERMISSIONS, permissionGranted } from "./permission-policy.ts";

const app = { requestingUrl: "fdash://app/", isMainFrame: true };

describe("the desktop app's permission policy", () => {
  it("grants the app page only what fdash uses: writing text to the clipboard", () => {
    expect([...GRANTED_PERMISSIONS]).toEqual(["clipboard-sanitized-write"]);
    expect(permissionGranted({ ...app, permission: "clipboard-sanitized-write" })).toBe(true);
  });

  it("denies everything else Electron would grant by default", () => {
    for (const permission of [
      "media",
      "geolocation",
      "notifications",
      "clipboard-read",
      "fullscreen",
      "pointerLock",
      "hid",
      "serial",
      "usb",
      "midiSysex",
      "openExternal",
      "display-capture",
      "window-management",
      "storage-access",
      "unknown",
    ]) {
      expect(permissionGranted({ ...app, permission })).toBe(false);
    }
  });

  it("denies even the clipboard to plugin pages and to any other origin", () => {
    const permission = "clipboard-sanitized-write";
    expect(
      permissionGranted({
        permission,
        requestingUrl: "fdash://app/api/v1/plugins/x/ui/",
        isMainFrame: false,
      }),
    ).toBe(false);
    expect(permissionGranted({ permission, requestingUrl: "https://example.com/", isMainFrame: true })).toBe(
      false,
    );
    expect(permissionGranted({ permission, requestingUrl: "fdash://other/", isMainFrame: true })).toBe(false);
  });
});
