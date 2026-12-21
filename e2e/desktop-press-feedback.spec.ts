import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { expectMousePressShows } from "./pages/press-feedback.ts";

/**
 * A press answers at once with a mouse too (owner decision 2026-12-21): a function key shows the
 * press veil while the button is held, and loses it after the release.
 */

test("a function key shows the press while the mouse button is held", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.expectFocused();
  // In a folder, where New folder is enabled (a disabled key takes no press).
  await app.left.cursorTo("media");
  await app.press("Enter");
  await app.left.expectFolder("media");
  await expectMousePressShows(page, app.functionKey("New folder"));
});
