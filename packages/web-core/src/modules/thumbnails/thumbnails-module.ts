import type { CoreModule } from "../core-module.ts";

/** The setting that switches the pictures on and off ("Thumbnails in the list"). */
export const THUMBNAILS_SETTING = "shown";

/**
 * List thumbnails as a module (ADR-0034, ADR-0031): no commands, keys or entries; one setting,
 * on by default. The app's half draws a file's rendition in place of its row icon
 * through the row decoration slot.
 */
export const THUMBNAILS_MODULE: CoreModule = {
  id: "thumbnails",
  settings: [
    { key: THUMBNAILS_SETTING, labelKey: "thumbnails.setting", category: "files", section: "lists" },
  ],
};
