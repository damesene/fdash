import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * A dialog's title and its actions bar stay in view while its body scrolls (owner 2026-12-21:
 * "Settings should have a static bottom bar with Cancel and Save that does not scroll"), on the
 * desktop in a low window and on the phone with the on-screen keyboard open.
 */

test("Settings keeps its title, Cancel and Save in view while its body scrolls", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.openSettings();
  // The on-screen keyboard leaves only the upper part of the phone's screen.
  await app.lowerWindow();
  await app.dialogFrame.expectActionsPinned(app.settings.dialog, ["Cancel", "Save"]);
  // The pinned bar still works: Cancel closes the dialog.
  await app.settings.cancel();
});

test("the keyboard shortcuts page keeps Cancel and Save in view", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.openSettings();
  await app.settings.openShortcuts();
  await app.dialogFrame.expectActionsPinned(app.shortcuts.dialog, ["Cancel", "Save"]);
});
