import { expect, test } from "@playwright/test";
import { clearJobs, clearUserData, resetWorkRoot } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Saved tab sets and bookmarks (brief 11.5, M4 plan): the tab menu saves the open tabs under a
 * name and bookmarks the tab's folder; the Bookmarks dialog lists roots, bookmarks and sets.
 */

test.beforeEach(async ({ request }) => {
  await clearJobs(request);
  await clearUserData(request);
  resetWorkRoot();
});

test("saves the open tabs as a set and opens the set again", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("work:/src");
  await app.left.expectFolder("src");
  await app.press("Alt+t");
  await app.left.goTo("work:/dst");
  await app.left.expectFolder("dst");
  await app.right.goTo("media:/Movies");
  await app.right.expectFolder("Movies");

  await app.right.openTabMenu("Movies");
  await app.menus.expectOpen("Tab Movies");
  await app.menus.choose("Tab Movies", "Save tab set");
  await app.tabSetDialog.save("Work");
  await expect(app.notice).toHaveText("Tab set “Work” saved.");

  // Other tabs meanwhile; opening the set brings its tabs back.
  await app.left.openTabMenu("dst");
  await app.menus.choose("Tab dst", "Close other tabs");
  await expect(app.left.tabs).toHaveCount(1);
  const bookmarks = await app.openBookmarks();
  await bookmarks.expectGroup("Saved tab sets", ["Work"]);
  await bookmarks.open("Saved tab sets", "Work");
  await expect(app.left.tabs).toHaveText(["src", "dst"]);
  await expect(app.right.tabs).toHaveText(["Movies"]);
  await app.left.expectFolder("src");
});

test("bookmarks a tab's folder from the tab menu and opens it from the Bookmarks dialog", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("media:/Movies");
  await app.left.expectFolder("Movies");
  await app.left.openTabMenu("Movies");
  await app.menus.expectItems("Tab Movies", [
    "Close tab",
    "Close other tabs",
    "Duplicate tab",
    "Lock tab",
    "Set as home",
    "Save tab set",
    "Bookmark this folder",
  ]);
  await app.menus.choose("Tab Movies", "Bookmark this folder");
  await expect(app.notice).toHaveText("Bookmark added.");

  await app.left.goTo("work:/");
  await app.left.expectFolder("work");
  const bookmarks = await app.openBookmarks();
  await bookmarks.expectGroup("Bookmarks", ["media:/Movies"]);
  await bookmarks.open("Bookmarks", "media:/Movies");
  await app.left.expectFolder("Movies");

  // The menu now offers to remove it.
  await app.left.openTabMenu("Movies");
  await app.menus.choose("Tab Movies", "Remove bookmark");
  await expect(app.notice).toHaveText("Bookmark removed.");
  await app.openBookmarks();
  await bookmarks.expectGroup("Bookmarks", []);
});
