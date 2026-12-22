import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { singleGoHome } from "./pages/go-home.ts";

/**
 * Go home on a phone (owner decision 2026-12-22): the path row's button opens the home folder, or
 * the roots overview while none is set.
 */

test("a tap on Go home opens the roots until a home is set, then the home", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  const home = singleGoHome(app.single);

  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await home.press();
  await app.single.expectFolder("Roots");

  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressTab("src");
  await app.menus.choose("Tab src", "Set as home");

  await app.single.goTo("/media/Movies");
  await app.single.expectFolder("Movies");
  await home.press();
  await app.single.expectFolder("src");
});
