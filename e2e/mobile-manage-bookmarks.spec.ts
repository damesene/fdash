import { expect, test } from "./fixtures/test.ts";
import { singleHotlist } from "./pages/bookmarks-hotlist.ts";
import { clearBookmarks, manageBookmarks } from "./pages/bookmarks-places.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Managing bookmarks on a phone (owner decisions 2026-12-21 and 2026-12-22): "Manage bookmarks…" of
 * the bookmark button opens the places drawer ("Bookmarks"); a finger reorders the
 * bookmarks by their handles (owner decision 2026-12-22) and removes one with a tap; the handle
 * and Remove are finger-sized (`--fd-hit-area`); the order is stored and the hotlist follows it.
 * Tapping a tab closes the drawer; tapping a bookmark opens it in the tab under the drawer.
 */

test.beforeEach(async ({ request }) => {
  await clearBookmarks(request);
});

test("a finger drags bookmarks by their handles and taps remove one; the order is kept", async ({ page }) => {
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

  await bookmarks.drag("/work/dst", "/work/src");
  await bookmarks.places.expectGroup("Bookmarks", ["/work/dst", "/work/src"]);
  await bookmarks.drag("/work/dst", "/work/src");
  await bookmarks.places.expectGroup("Bookmarks", ["/work/src", "/work/dst"]);
  await bookmarks.remove("/work/src");
  await bookmarks.places.expectGroup("Bookmarks", ["/work/dst"]);
  await app.single.places.expectOpen(true);
  await app.single.tapTab("dst");
  await app.single.expectFolder("dst");
  await app.single.places.expectOpen(false);

  await app.reload();
  await hotlist.open();
  // The tab still shows /work/dst, which is bookmarked.
  await hotlist.expectItems(["/work/dst", "Remove current folder", "Manage bookmarks…"]);
});

test("Back and a swipe close the drawer straight to the tab shown before", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressTab("src");
  await app.menus.choose("Tab src", "Duplicate tab");
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.expectTabNames(["src", "dst", "Roots"]);

  // Back closes the drawer and changes nothing else (no folder history step).
  await manageBookmarks(page, app);
  await app.single.places.expectOpen(true);
  await app.goBack();
  await app.single.places.expectOpen(false);
  await app.single.expectFolder("dst");
  await app.single.expectShownTabStays("dst");
  await app.single.expectTabNames(["src", "dst", "Roots"]);

  // Pushing the drawer away shows the tab under it, never the first tab on the way.
  await manageBookmarks(page, app);
  await app.single.places.expectOpen(true);
  await app.single.places.swipeClosed();
  await app.single.places.expectOpen(false);
  await app.single.expectShownTabStays("dst");
  await app.single.expectFolder("dst");
});

test("a bookmark tapped in the drawer opens in the tab under it", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  const hotlist = singleHotlist(page, app.single);
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await hotlist.open();
  await hotlist.choose("Add current folder");
  await hotlist.expectBookmarked(true);
  await app.single.newTab();
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.expectTabNames(["src", "dst", "Roots"]);

  const bookmarks = await manageBookmarks(page, app);
  await bookmarks.places.open("Bookmarks", "/work/src");
  await app.single.places.expectOpen(false);
  await app.single.expectFolder("src");
  await expect(app.single.activeTab).toHaveAccessibleName("src");
  // The second tab now shows src; no tab was added or switched to.
  await app.single.expectTabNames(["src", "src", "Roots"]);
  await app.single.expectActiveTabAt(1);
});
