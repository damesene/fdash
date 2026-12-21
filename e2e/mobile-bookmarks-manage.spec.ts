import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Managing bookmarks on a phone (owner decisions 2026-12-21): "Manage bookmarks…" of the star
 * shows the full-screen "Bookmarks" page of the pager, not a dialog; each bookmark is moved up or
 * down and removed with a tap on its buttons, which are finger-sized (`--fd-hit-area`); the order
 * is stored and the hotlist follows it. Tapping a tab leaves the page.
 */

test("taps move bookmarks and remove one; the order is kept and the buttons are finger-sized", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  const { hotlist } = app.single;
  for (const path of ["/work/src", "/work/dst"]) {
    await app.single.goTo(path);
    await hotlist.open();
    await hotlist.choose("Add current folder");
    await hotlist.expectStarred(true);
  }
  const bookmarks = await app.openBookmarks();
  await bookmarks.expectGroup("Bookmarks", ["/work/src", "/work/dst"]);
  await app.single.checks.expectTouchTargets(bookmarks.bookmarkButtons("/work/src"));

  await bookmarks.bookmarkAction("/work/dst", "Move up");
  await bookmarks.expectGroup("Bookmarks", ["/work/dst", "/work/src"]);
  await bookmarks.bookmarkAction("/work/dst", "Move down");
  await bookmarks.expectGroup("Bookmarks", ["/work/src", "/work/dst"]);
  await bookmarks.bookmarkAction("/work/src", "Remove");
  await bookmarks.expectGroup("Bookmarks", ["/work/dst"]);
  await app.single.expectBookmarksPageShown(true);
  await app.single.tapTab("dst");
  await app.single.expectFolder("dst");
  await app.single.expectBookmarksPageShown(false);

  await app.reload();
  await hotlist.open();
  // The tab still shows /work/dst, which is bookmarked.
  await hotlist.expectItems(["/work/dst", "Remove current folder", "Manage bookmarks…"]);
});
