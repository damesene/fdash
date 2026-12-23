import { expect, test } from "./fixtures/test.ts";
import { panelHotlist } from "./pages/bookmarks-hotlist.ts";
import { clearBookmarks } from "./pages/bookmarks-places.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The bookmark hotlist of each path row (Total Commander's directory hotlist, owner decision
 * 2026-12-20): the bookmark button at the end of the row is filled while the tab's folder is
 * bookmarked and opens a popup at the button with the bookmarks, then adding or removing the folder, then managing
 * the bookmarks. Ctrl+D opens the active panel's hotlist.
 */

test.beforeEach(async ({ request }) => {
  await clearBookmarks(request);
});

test("the bookmark button adds and removes the folder and shows whether it is bookmarked", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  const hotlist = panelHotlist(page, app.left);
  await hotlist.expectBookmarked(false);

  const button = await hotlist.buttonBox();
  await hotlist.open();
  await hotlist.expectAtButton(button);
  await hotlist.expectItems(["Add current folder", "Manage bookmarks…"]);
  await hotlist.choose("Add current folder");
  await expect(app.notice).toHaveText("Bookmark added.");
  await hotlist.expectBookmarked(true);
  // The other panel's folder is not bookmarked.
  await panelHotlist(page, app.right).expectBookmarked(false);

  await hotlist.open();
  await hotlist.expectItems(["/work/src", "Remove current folder", "Manage bookmarks…"]);
  await hotlist.choose("Remove current folder");
  await expect(app.notice).toHaveText("Bookmark removed.");
  await hotlist.expectBookmarked(false);
});

test("a bookmark opens in the panel whose bookmark button was used; Ctrl+D opens the active panel's hotlist", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await panelHotlist(page, app.right).open();
  await panelHotlist(page, app.right).choose("Add current folder");
  await panelHotlist(page, app.right).expectBookmarked(true);

  // The left panel's button lists the same bookmarks and opens them there.
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await panelHotlist(page, app.left).open();
  await panelHotlist(page, app.left).choose("/work/dst");
  await app.left.expectFolder("dst");
  await panelHotlist(page, app.left).expectBookmarked(true);

  // Ctrl+D: the active (left) panel's hotlist at its button, kept from the browser's own Ctrl+D.
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.left.list.focus();
  const button = await panelHotlist(page, app.left).buttonBox();
  expect(await app.pressIsKeptFromBrowser("Control+d")).toBe(true);
  await panelHotlist(page, app.left).expectAtButton(button);
  await panelHotlist(page, app.left).expectItems(["/work/dst", "Add current folder", "Manage bookmarks…"]);
  await panelHotlist(page, app.left).choose("Manage bookmarks…");
  await expect(app.dialog("Bookmarks")).toBeVisible();
});

test("each panel's hotlist stays inside its panel, never reaching over the other one", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  for (const panel of [app.left, app.right]) {
    const hotlist = panelHotlist(page, panel);
    await hotlist.openInside(panel.region, app.menus);
    await app.press("Escape");
    await expect(hotlist.menu).toHaveCount(0);
  }
});
