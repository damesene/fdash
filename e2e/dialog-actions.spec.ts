import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * A dialog's title and its actions bar stay in view while its body scrolls (owner 2026-12-21:
 * "Settings should have a static bottom bar with Cancel and Save that does not scroll"), on the
 * desktop in a low window and on the phone with the on-screen keyboard open.
 */

test("Settings keeps its title and Close in view while its body scrolls", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.openSettings();
  await app.settings.show("Files and tabs");
  // The on-screen keyboard leaves only the upper part of the phone's screen.
  await app.lowerWindow();
  await app.dialogFrame.expectActionsPinned(app.settings.dialog, ["Close"]);
  // The pinned button still works.
  await app.settings.close();
});

test("the keyboard shortcuts page keeps Close and the strip that says what is saved in view", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.openSettings();
  await app.settings.openShortcuts();
  await app.dialogFrame.expectActionsPinned(app.shortcuts.dialog, ["Close"]);
  await app.settings.expectStatusOnScreen("Changes are saved at once.");
});
