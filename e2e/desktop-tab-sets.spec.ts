import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { InsecureContext } from "./pages/insecure-context.ts";
import { clearTabSets, TabSetDialog } from "./pages/tab-sets-dialog.ts";

/**
 * Saved tab sets (brief 11.5, M4 plan): the tab menu saves the open tabs under a name; the places
 * dialog (Alt+B) lists them and opens one.
 */

test.beforeEach(async ({ request }) => {
  await clearTabSets(request);
});

test("saves the open tabs as a set and opens the set again", async ({ page }) => {
  const app = new FdashApp(page);
  const dialog = new TabSetDialog(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.press("Alt+t");
  await app.left.goTo("/work/dst");
  await app.left.expectFolder("dst");
  await app.right.goTo("/media/Movies");
  await app.right.expectFolder("Movies");

  await app.right.openTabMenu("Movies");
  await app.menus.expectOpen("Tab Movies");
  await app.menus.choose("Tab Movies", "Save tab set");
  await app.expectNoPageOverflow();
  await dialog.save("Work");
  await expect(app.notice).toHaveText("Tab set “Work” saved.");

  // Other tabs meanwhile; opening the set brings its tabs back.
  await app.left.openTabMenu("dst");
  await app.menus.choose("Tab dst", "Close other tabs");
  await expect(app.left.tabs).toHaveCount(1);
  const places = await app.openPlaces();
  await places.expectGroup("Saved tab sets", ["Work"]);
  await places.open("Saved tab sets", "Work");
  await expect(app.left.tabs).toHaveText(["src", "dst"]);
  await expect(app.right.tabs).toHaveText(["Movies"]);
  await app.left.expectFolder("src");
});

test("saves a tab set without crypto.randomUUID (plain HTTP)", async ({ page }) => {
  const insecure = new InsecureContext(page);
  await insecure.removeRandomUuid();
  const app = new FdashApp(page);
  await app.open();
  await insecure.expectRandomUuidMissing();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.left.openTabMenu("src");
  await app.menus.choose("Tab src", "Save tab set");
  await new TabSetDialog(page).save("Insecure");
  await expect(app.notice).toHaveText("Tab set “Insecure” saved.");
});
