import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { expectActionPressShows, expectMenuItemPressShows } from "./pages/press-feedback.ts";

/**
 * A press answers at once on a phone (owner decision 2026-12-21): an action bar icon and a menu
 * item in a sheet show the press veil while the finger is down, and lose it after the lift.
 */

test("an action bar icon and a sheet's menu item show the press while the finger is down", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await expectActionPressShows(app.single.touch, app.single.actionBar, "Sort");
  // The tap opened the Sort sheet; close it before the next press.
  await app.menus.close("Sort");
  await app.single.hotlist.open();
  await app.single.hotlist.expectSheet();
  await expectMenuItemPressShows(app.single.touch, app.single.hotlist.menu, "Manage bookmarks…");
});
