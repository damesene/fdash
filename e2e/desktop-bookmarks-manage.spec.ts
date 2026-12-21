import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The bookmarks dialog ("Manage bookmarks…", owner decision 2026-12-21): each bookmark can be moved
 * up or down and removed right there; the order is stored and the hotlist follows it.
 */

const FOLDERS = ["/work/src", "/work/dst", "/media/Movies"];

async function bookmarkThree(app: FdashApp): Promise<void> {
  await app.open();
  for (const path of FOLDERS) {
    await app.left.goTo(path);
    await app.left.hotlist.open();
    await app.left.hotlist.choose("Add current folder");
    await app.left.hotlist.expectStarred(true);
  }
}

test("moves bookmarks up and down and removes one in the dialog; the order is kept", async ({ page }) => {
  const app = new FdashApp(page);
  await bookmarkThree(app);
  const bookmarks = await app.openBookmarks();
  await bookmarks.expectGroup("Bookmarks", FOLDERS);
  await bookmarks.expectBookmarkAction("/work/src", "Move up", false);
  await bookmarks.expectBookmarkAction("/media/Movies", "Move down", false);

  await bookmarks.bookmarkAction("/media/Movies", "Move up");
  await bookmarks.expectGroup("Bookmarks", ["/work/src", "/media/Movies", "/work/dst"]);
  await bookmarks.bookmarkAction("/work/src", "Move down");
  await bookmarks.expectGroup("Bookmarks", ["/media/Movies", "/work/src", "/work/dst"]);
  await bookmarks.bookmarkAction("/work/dst", "Remove");
  await bookmarks.expectGroup("Bookmarks", ["/media/Movies", "/work/src"]);
  await expect(bookmarks.scope).toBeVisible();
  await app.press("Escape");

  // Stored: after a reload the dialog and the hotlist show the same order.
  await app.reload();
  await app.left.hotlist.open();
  await app.left.hotlist.expectItems([
    "/media/Movies",
    "/work/src",
    "Remove current folder",
    "Manage bookmarks…",
  ]);
  await app.press("Escape");
  const again = await app.openBookmarks();
  await again.expectGroup("Bookmarks", ["/media/Movies", "/work/src"]);
});

test("a bookmark moves with the keyboard, which stays on its buttons", async ({ page }) => {
  const app = new FdashApp(page);
  await bookmarkThree(app);
  const bookmarks = await app.openBookmarks();
  await bookmarks.bookmarkAction("/work/dst", "Move up");
  await bookmarks.expectGroup("Bookmarks", ["/work/dst", "/work/src", "/media/Movies"]);
  // Move up is now disabled; focus went to the row's next button, so Enter moves it back down.
  await app.press("Enter");
  await bookmarks.expectGroup("Bookmarks", ["/work/src", "/work/dst", "/media/Movies"]);
});
