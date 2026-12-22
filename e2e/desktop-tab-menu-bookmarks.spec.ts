import { expect, test } from "./fixtures/test.ts";
import { clearBookmarks } from "./pages/bookmarks-places.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Bookmarks from the tab menu (M4 plan): "Bookmark this folder" ends the tab menu, after "Set as
 * home" and what other modules add; the places dialog lists the bookmark, and the menu then offers
 * "Remove bookmark".
 */

test.beforeEach(async ({ request }) => {
  await clearBookmarks(request);
});

test("bookmarks a tab's folder from the tab menu and opens it from the places dialog", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/media/Movies");
  await app.left.expectFolder("Movies");
  await app.left.openTabMenu("Movies");
  await app.menus.expectFirstItems("Tab Movies", [
    "Close tab",
    "Close other tabs",
    "Close all tabs",
    "Copy tab to other panel",
    "Move tab to other panel",
    "Move tab left",
    "Move tab right",
    "Duplicate tab",
    "Lock tab",
    "Set as home",
  ]);
  await app.menus.expectLastItems("Tab Movies", ["Bookmark this folder"]);
  await app.menus.choose("Tab Movies", "Bookmark this folder");
  await expect(app.notice).toHaveText("Bookmark added.");

  await app.left.goTo("/work");
  await app.left.expectFolder("work");
  const places = await app.openPlaces();
  await places.expectGroup("Bookmarks", ["/media/Movies"]);
  await places.open("Bookmarks", "/media/Movies");
  await app.left.expectFolder("Movies");

  // The menu now offers to remove it.
  await app.left.openTabMenu("Movies");
  await app.menus.choose("Tab Movies", "Remove bookmark");
  await expect(app.notice).toHaveText("Bookmark removed.");
  await app.openPlaces();
  await places.expectGroup("Bookmarks", []);
});
