import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/test.ts";
import { panelHotlist } from "./pages/bookmarks-hotlist.ts";
import { clearBookmarks, manageBookmarks } from "./pages/bookmarks-places.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The bookmarks dialog ("Manage bookmarks…", owner decisions 2026-12-21 and 2026-12-22): each
 * bookmark is reordered by dragging its handle (or with the keyboard on it) and removed right
 * there; the order is stored and the hotlist follows it.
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

test("reorders bookmarks by dragging their handles and removes one in the dialog; the order is kept", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await bookmarkThree(page, app);
  const bookmarks = await manageBookmarks(page, app);
  await bookmarks.places.expectGroup("Bookmarks", FOLDERS);

  await bookmarks.drag("/media/Movies", "/work/src");
  await bookmarks.places.expectGroup("Bookmarks", ["/media/Movies", "/work/src", "/work/dst"]);
  await bookmarks.drag("/media/Movies", "/work/dst");
  await bookmarks.places.expectGroup("Bookmarks", ["/work/src", "/work/dst", "/media/Movies"]);
  await bookmarks.drag("/work/src", "/work/dst");
  await bookmarks.places.expectGroup("Bookmarks", ["/work/dst", "/work/src", "/media/Movies"]);
  await bookmarks.remove("/work/dst");
  await bookmarks.places.expectGroup("Bookmarks", ["/work/src", "/media/Movies"]);
  await expect(bookmarks.places.scope).toBeVisible();
  await app.press("Escape");

  // Stored: after a reload the dialog and the hotlist show the same order.
  await app.reload();
  await panelHotlist(page, app.left).open();
  await panelHotlist(page, app.left).expectItems([
    "/work/src",
    "/media/Movies",
    "Remove current folder",
    "Manage bookmarks…",
  ]);
  await app.press("Escape");
  const again = await manageBookmarks(page, app);
  await again.places.expectGroup("Bookmarks", ["/work/src", "/media/Movies"]);
});

test("a bookmark moves with the keyboard on its handle, with announcements; Escape cancels", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await bookmarkThree(page, app);
  const bookmarks = await manageBookmarks(page, app);
  await bookmarks.moveWithKeys("/media/Movies", "ArrowUp", 2);
  await bookmarks.places.expectGroup("Bookmarks", ["/media/Movies", "/work/src", "/work/dst"]);
  await bookmarks.expectHeard("/media/Movies dropped at position 1 of 3.");
  // The handle keeps the focus; Escape puts an item picked up again back where it was, and the
  // dialog stays open.
  await expect(bookmarks.handle("/media/Movies")).toBeFocused();
  await bookmarks.cancelMove("/media/Movies", "ArrowDown");
  await expect(bookmarks.places.scope).toBeVisible();
  await bookmarks.places.expectGroup("Bookmarks", ["/media/Movies", "/work/src", "/work/dst"]);
});
