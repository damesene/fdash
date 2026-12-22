import { test } from "./fixtures/test.ts";
import { singleHotlist } from "./pages/bookmarks-hotlist.ts";
import { clearBookmarks } from "./pages/bookmarks-places.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The bookmark hotlist on a phone (owner decision 2026-12-20): the bookmark button next to the
 * path menu (⋮) opens the hotlist as a bottom sheet.
 */

test.beforeEach(async ({ request }) => {
  await clearBookmarks(request);
});

test("the bookmark button opens the hotlist as a sheet, adds the folder and opens a bookmark", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  const hotlist = singleHotlist(page, app.single);
  await hotlist.expectBookmarked(false);
  await hotlist.open();
  await hotlist.expectSheet();
  await hotlist.expectItems(["Add current folder", "Manage bookmarks…"]);
  await hotlist.choose("Add current folder");
  await hotlist.expectBookmarked(true);

  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await hotlist.expectBookmarked(false);
  await hotlist.open();
  await hotlist.choose("/work/dst");
  await app.single.expectFolder("dst");
  await hotlist.expectBookmarked(true);
});
