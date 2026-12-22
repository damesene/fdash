import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { singleGoHome } from "./pages/go-home.ts";

/** Go home on a phone (owner decision 2026-12-22): the path row's button opens the home folder. */

test("Go home is disabled until a home is set, then a tap opens it", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  const home = singleGoHome(app.single);
  await home.expectDisabled();

  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressTab("src");
  await app.menus.choose("Tab src", "Set as home");
  await home.expectEnabled();

  await app.single.goTo("/media/Movies");
  await app.single.expectFolder("Movies");
  await home.press();
  await app.single.expectFolder("src");
});
