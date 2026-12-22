import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import {
  expectActionPressShows,
  expectMenuItemPressShows,
  expectTabPressShows,
} from "./pages/press-feedback.ts";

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
  // The tap opened the Sort sheet: its items show the press too.
  await app.menus.expectOpen("Sort");
  await expectMenuItemPressShows(app.single.touch, app.menus.named("Sort"), "Sort by size");
});

test("a held tab shows the press on its rounded browser tab shape, not on the button's rectangle", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await expectTabPressShows(app.single.touch, app.single.tab("dst"));
});
