import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { panelGoHome } from "./pages/go-home.ts";

/**
 * Go home (owner decision 2026-12-22): a button in each path row, next to the bookmark button,
 * opens the folder set with "Set as home" in that row's panel; Alt+G does the same in the active
 * panel. Disabled while no home folder is set.
 */

test("Go home is disabled until a home is set, then opens it from either path row and with Alt+G", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  const left = panelGoHome(app.left);
  const right = panelGoHome(app.right);
  await left.expectDisabled();
  await right.expectDisabled();

  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.left.openTabMenu("src");
  await app.menus.choose("Tab src", "Set as home");
  await left.expectEnabled();
  await right.expectEnabled();

  await right.press();
  await app.right.expectFolder("src");
  await app.right.goTo("/media/Movies");
  await app.right.expectFolder("Movies");

  await app.left.goTo("/media/Music");
  await app.left.expectFolder("Music");
  await app.press("Alt+g");
  await app.left.expectFolder("src");
  await expect(app.right.tabs).toHaveText(["Movies"]);
});
