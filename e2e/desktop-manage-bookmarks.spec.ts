import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/test.ts";
import { panelHotlist } from "./pages/bookmarks-hotlist.ts";
import { clearBookmarks, manageBookmarks } from "./pages/bookmarks-places.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The bookmarks dialog ("Manage bookmarks…", owner decision 2026-12-21): each bookmark can be moved
 * up or down and removed right there; the order is stored and the hotlist follows it.
 */

test.beforeEach(async ({ request }) => {
  await clearBookmarks(request);
});

const FOLDERS = ["/work/src", "/work/dst", "/media/Movies"];

async function bookmarkThree(page: Page, app: FdashApp): Promise<void> {
  await app.open();
  for (const path of FOLDERS) {
    await app.left.goTo(path);
    await panelHotlist(page, app.left).open();
    await panelHotlist(page, app.left).choose("Add current folder");
    await panelHotlist(page, app.left).expectBookmarked(true);
  }
}

test("moves bookmarks up and down and removes one in the dialog; the order is kept", async ({ page }) => {
  const app = new FdashApp(page);
  await bookmarkThree(page, app);
  const bookmarks = await manageBookmarks(page, app);
  await bookmarks.places.expectGroup("Bookmarks", FOLDERS);
  await bookmarks.expectAction("/work/src", "Move up", false);
  await bookmarks.expectAction("/media/Movies", "Move down", false);

  await bookmarks.action("/media/Movies", "Move up");
  await bookmarks.places.expectGroup("Bookmarks", ["/work/src", "/media/Movies", "/work/dst"]);
  await bookmarks.action("/work/src", "Move down");
  await bookmarks.places.expectGroup("Bookmarks", ["/media/Movies", "/work/src", "/work/dst"]);
  await bookmarks.action("/work/dst", "Remove");
  await bookmarks.places.expectGroup("Bookmarks", ["/media/Movies", "/work/src"]);
  await expect(bookmarks.places.scope).toBeVisible();
  await app.press("Escape");

  // Stored: after a reload the dialog and the hotlist show the same order.
  await app.reload();
  await panelHotlist(page, app.left).open();
  await panelHotlist(page, app.left).expectItems([
    "/media/Movies",
    "/work/src",
    "Remove current folder",
    "Manage bookmarks…",
  ]);
  await app.press("Escape");
  const again = await manageBookmarks(page, app);
  await again.places.expectGroup("Bookmarks", ["/media/Movies", "/work/src"]);
});

test("a bookmark moves with the keyboard, which stays on its buttons", async ({ page }) => {
  const app = new FdashApp(page);
  await bookmarkThree(page, app);
  const bookmarks = await manageBookmarks(page, app);
  await bookmarks.action("/work/dst", "Move up");
  await bookmarks.places.expectGroup("Bookmarks", ["/work/dst", "/work/src", "/media/Movies"]);
  // Move up is now disabled; focus went to the row's next button, so Enter moves it back down.
  await app.press("Enter");
  await bookmarks.places.expectGroup("Bookmarks", ["/work/src", "/work/dst", "/media/Movies"]);
});
