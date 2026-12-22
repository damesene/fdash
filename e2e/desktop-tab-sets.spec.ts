import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { InsecureContext } from "./pages/insecure-context.ts";
import { clearTabSets, TabSetDialog } from "./pages/tab-sets-dialog.ts";
import { addFromPlaces, TabSetsMenu } from "./pages/tab-sets-menu.ts";

/**
 * Saved tab sets (brief 11.5, M4 plan; owner decision 2026-12-22): the tab menu saves the open
 * tabs under a name; "Tab sets…" in the tab menu and the places dialog (Alt+B) list them, open one
 * in place of the unlocked tabs (with Undo) or add its tabs.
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

test("Tab sets… opens a set in place of the unlocked tabs, and Undo restores them", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.right.goTo("/media/Movies");
  await app.right.expectFolder("Movies");
  await app.right.openTabMenu("Movies");
  await app.menus.choose("Tab Movies", "Save tab set");
  await new TabSetDialog(page).save("Work");

  // Other tabs meanwhile: a locked one on dst, another on Music, and the work root on the right.
  await app.left.goTo("/work/dst");
  await app.left.expectFolder("dst");
  await app.left.openTabMenu("dst");
  await app.menus.choose("Tab dst", "Lock tab");
  await app.press("Alt+t");
  await app.left.goTo("/media/Music");
  await app.left.expectFolder("Music");
  await app.right.goTo("/work");
  await app.right.expectFolder("work");

  // "Tab sets…" sits right under "Save tab set".
  await app.left.openTabMenu("Music");
  await app.menus.expectLastItems("Tab Music", ["Save tab set", "Tab sets…", "Bookmark this folder"]);
  await app.menus.choose("Tab Music", "Tab sets…");
  const sets = new TabSetsMenu(page);
  await sets.expectOpen();
  await sets.expectItems(["Work", "Add Work to tabs"]);
  await sets.open("Work");
  await expect(app.left.tabs).toHaveText(["dst", "src"]);
  await expect(app.right.tabs).toHaveText(["Movies"]);
  await app.left.expectFolder("src");
  await expect(app.notice).toContainText("Tab set “Work” opened.");

  await app.messages.action("Undo").click();
  await expect(app.left.tabs).toHaveText(["dst", "Music"]);
  await expect(app.right.tabs).toHaveText(["work"]);
  await app.left.expectFolder("Music");
  await expect(app.notice).toHaveText("Tabs restored.");
});

test("the + of a set's row adds its tabs, skipping folders open in the panel", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.press("Alt+t");
  await app.left.goTo("/work/dst");
  await app.left.expectFolder("dst");
  await app.right.goTo("/media/Movies");
  await app.right.expectFolder("Movies");
  await app.left.openTabMenu("dst");
  await app.menus.choose("Tab dst", "Save tab set");
  await new TabSetDialog(page).save("Work");

  await app.left.openTabMenu("dst");
  await app.menus.choose("Tab dst", "Close other tabs");
  await app.right.goTo("/work");
  await app.right.expectFolder("work");

  await app.left.openTabMenu("dst");
  await app.menus.choose("Tab dst", "Tab sets…");
  await new TabSetsMenu(page).add("Work");
  // dst is open already; the shown tabs stay shown.
  await expect(app.left.tabs).toHaveText(["dst", "src"]);
  await expect(app.right.tabs).toHaveText(["work", "Movies"]);
  await app.left.expectFolder("dst");
  await expect(app.notice).toHaveText("2 tabs of “Work” added.");

  // The places view has the same row; every folder is open now.
  const places = await app.openPlaces();
  await places.expectGroup("Saved tab sets", ["Work"]);
  await addFromPlaces(places, "Work");
  await expect(app.notice).toHaveText("The folders of “Work” are open already.");
  await expect(app.left.tabs).toHaveText(["dst", "src"]);
  await expect(app.right.tabs).toHaveText(["work", "Movies"]);
});
