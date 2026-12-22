import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { clearTabSets, TabSetDialog } from "./pages/tab-sets-dialog.ts";
import { addFromPlaces, TabSetsMenu } from "./pages/tab-sets-menu.ts";

/**
 * Saved tab sets on a phone: the tab menu (a long-press on a tab) saves them and lists them in a
 * sheet ("Tab sets…"); the places drawer lists them with the same rows.
 */

test.beforeEach(async ({ request }) => {
  await clearTabSets(request);
});

test("saves the tabs from a tab's menu and lists the set in the places drawer", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressTab("src");
  await app.menus.choose("Tab src", "Save tab set");
  await new TabSetDialog(page).save("Phone");

  // Tab sets show in the places drawer a swipe on the first tab opens.
  await app.single.tapTab("src");
  await app.single.swipeRight();
  await app.single.places.list.expectGroup("Saved tab sets", ["Phone"]);
});

test("Tab sets… opens a set as a sheet, keeps the locked tab, undoes, and its + adds tabs", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressTab("src");
  await app.menus.choose("Tab src", "Save tab set");
  await new TabSetDialog(page).save("Phone");

  // The tab moves on to dst and is locked there.
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.longPressTab("dst");
  await app.menus.choose("Tab dst", "Lock tab");
  await app.single.expectTabNames(["dst, locked", "Roots"]);

  const sets = new TabSetsMenu(page, (target) => app.single.touch.tap(target));
  await app.single.longPressTab("dst, locked");
  await app.menus.choose("Tab dst", "Tab sets…");
  await sets.expectOpen();
  await sets.expectSheet();
  await sets.expectItems(["Phone", "Add Phone to tabs"]);
  await sets.open("Phone");
  await app.single.expectTabNames(["dst, locked", "src", "Roots"]);
  await expect(app.notice).toContainText("Tab set “Phone” opened.");
  await app.single.touch.tap(app.messages.action("Undo"));
  await app.single.expectTabNames(["dst, locked", "Roots"]);
  await expect(app.notice).toHaveText("Tabs restored.");

  // The + adds the set's tabs; a second time from the places drawer nothing is left to add.
  await app.single.longPressTab("dst, locked");
  await app.menus.choose("Tab dst", "Tab sets…");
  await sets.add("Phone");
  await app.single.expectTabNames(["dst, locked", "src", "Roots"]);
  await expect(app.notice).toHaveText("1 tab of “Phone” added.");
  await app.single.swipeRight();
  const places = await app.expectPlaces();
  await places.expectGroup("Saved tab sets", ["Phone"]);
  await addFromPlaces(places, "Phone");
  await expect(app.notice).toHaveText("The folders of “Phone” are open already.");
  await app.single.expectTabNames(["dst, locked", "src", "Roots"]);
});
