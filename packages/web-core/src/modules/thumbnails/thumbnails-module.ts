import type { CoreModule } from "../core-module.ts";

/** The device setting that switches the pictures on and off ("Thumbnails in the list"). */
export const THUMBNAILS_SETTING = "shown";

/**
 * List thumbnails as a module (ADR-0034, ADR-0031): no commands, keys or entries; one device
 * setting, on by default. The app's half draws a file's rendition in place of its row icon
 * through the row decoration slot.
 */
export const THUMBNAILS_MODULE: CoreModule = {
  id: "thumbnails",
  deviceSettings: [{ key: THUMBNAILS_SETTING, default: true, labelKey: "thumbnails.setting" }],
};
