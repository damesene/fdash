import { test } from "./fixtures/test.ts";
import { singleHotlist } from "./pages/bookmarks-hotlist.ts";
import { clearBookmarks, manageBookmarks } from "./pages/bookmarks-places.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Managing bookmarks on a phone (owner decisions 2026-12-21): "Manage bookmarks…" of the bookmark button
 * shows the full-screen "Bookmarks" page of the pager, not a dialog; each bookmark is moved up or
 * down and removed with a tap on its buttons, which are finger-sized (`--fd-hit-area`); the order
 * is stored and the hotlist follows it. Tapping a tab leaves the page.
 */

test.beforeEach(async ({ request }) => {
  await clearBookmarks(request);
});

test("taps move bookmarks and remove one; the order is kept and the buttons are finger-sized", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  const hotlist = singleHotlist(page, app.single);
  for (const path of ["/work/src", "/work/dst"]) {
    await app.single.goTo(path);
    await hotlist.open();
    await hotlist.choose("Add current folder");
    await hotlist.expectBookmarked(true);
  }
  const bookmarks = await manageBookmarks(page, app);
  await bookmarks.places.expectGroup("Bookmarks", ["/work/src", "/work/dst"]);
  await app.single.checks.expectTouchTargets(bookmarks.buttons("/work/src"));

  await bookmarks.action("/work/dst", "Move up");
  await bookmarks.places.expectGroup("Bookmarks", ["/work/dst", "/work/src"]);
  await bookmarks.action("/work/dst", "Move down");
  await bookmarks.places.expectGroup("Bookmarks", ["/work/src", "/work/dst"]);
  await bookmarks.action("/work/src", "Remove");
  await bookmarks.places.expectGroup("Bookmarks", ["/work/dst"]);
  await app.single.expectPlacesPageShown(true);
  await app.single.tapTab("dst");
  await app.single.expectFolder("dst");
  await app.single.expectPlacesPageShown(false);

  await app.reload();
  await hotlist.open();
  // The tab still shows /work/dst, which is bookmarked.
  await hotlist.expectItems(["/work/dst", "Remove current folder", "Manage bookmarks…"]);
});

test("Back and a swipe leave the Bookmarks page straight to the tab shown before", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressTab("src");
  await app.menus.choose("Tab src", "Duplicate tab");
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.expectTabNames(["src", "dst", "Roots"]);

  // Back closes the page and changes nothing else (no folder history step).
  await manageBookmarks(page, app);
  await app.single.expectPlacesPageShown(true);
  await app.goBack();
  await app.single.expectPlacesPageShown(false);
  await app.single.expectFolder("dst");
  await app.single.expectShownTabStays("dst");
  await app.single.expectTabNames(["src", "dst", "Roots"]);

  // Swiping the page away shows the tab it came from, never the first tab on the way.
  await manageBookmarks(page, app);
  await app.single.expectPlacesPageShown(true);
  await app.single.swipeLeft();
  await app.single.expectPlacesPageShown(false);
  await app.single.expectShownTabStays("dst");
  await app.single.expectFolder("dst");
});
