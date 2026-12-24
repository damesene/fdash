import { expect, test } from "./fixtures/test.ts";
import { CoreTraffic } from "./pages/core-traffic.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { panelGoHome } from "./pages/go-home.ts";

/**
 * Go home (owner decision 2026-12-22): a button in each path row, next to the bookmark button,
 * opens the folder set with "Set as home" in that row's panel; Alt+G does the same in the active
 * panel. While no home folder is set, home is the roots overview (owner 2026-12-22).
 */

test("Go home opens the roots until a home is set, then the home from either path row and with Alt+G", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  const left = panelGoHome(app.left);
  const right = panelGoHome(app.right);

  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await left.press();
  await app.left.expectFolder("Roots");

  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.left.openTabMenu("src");
  await app.menus.choose("Tab src", "Set as home");

  await right.press();
  await app.right.expectFolder("src");
  await app.right.goTo("/media/Movies");
  await app.right.expectFolder("Movies");

  await app.left.goTo("/media/Music");
  await app.left.expectFolder("Music");
  await app.press("Alt+g");
  await app.left.expectFolder("src");
  await expect(app.right.tabs).toHaveText(["Movies"]);
  // The roots overview may be home too: Set as home there makes Go home open it again.
  await app.left.goTo("/");
  await app.left.expectFolder("Roots");
  await app.left.openTabMenu("Roots");
  await app.menus.choose("Tab Roots", "Set as home");
  await app.left.goTo("/media/Music");
  await app.left.expectFolder("Music");
  await left.press();
  await app.left.expectFolder("Roots");
});

test("a home just set is home at once, while the core has not answered yet", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  const saving = await new CoreTraffic(page).holdRequests("/me/settings");
  await app.left.openTabMenu("src");
  await app.menus.choose("Tab src", "Set as home");
  await saving.expectHeld();
  await panelGoHome(app.right).press();
  await app.right.expectFolder("src");
  await saving.release();
  await expect(app.notice).toHaveText("Home folder set.");
});

test("a home that could not be saved is not home, and the app says so", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await new CoreTraffic(page).failRequests("/me/settings", "IO_ERROR");
  await app.left.openTabMenu("src");
  await app.menus.choose("Tab src", "Set as home");
  await expect(app.notice).toContainText("The settings could not be saved");
  await panelGoHome(app.left).press();
  await app.left.expectFolder("Roots");
});
