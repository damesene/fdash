import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { clearTabSets, TabSetDialog } from "./pages/tab-sets-dialog.ts";

/** Saved tab sets on a phone: the tab menu (a long-press on a tab) saves them; the places page lists them. */

test.beforeEach(async ({ request }) => {
  await clearTabSets(request);
});

test("saves the tabs from a tab's menu and lists the set on the places page", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressTab("src");
  await app.menus.choose("Tab src", "Save tab set");
  await new TabSetDialog(page).save("Phone");

  // Tab sets show on the places page before the first tab.
  await app.single.tapTab("src");
  await app.single.swipeRight();
  await app.single.placesPage.expectGroup("Saved tab sets", ["Phone"]);
});
