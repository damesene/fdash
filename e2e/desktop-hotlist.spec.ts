import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The bookmark hotlist of each path row (Total Commander's directory hotlist, owner decision
 * 2026-12-20): the star at the end of the row is filled while the tab's folder is bookmarked and
 * opens a popup at the star with the bookmarks, then adding or removing the folder, then managing
 * the bookmarks. Ctrl+D opens the active panel's hotlist.
 */

test("the star adds and removes the folder and shows whether it is bookmarked", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  const { hotlist } = app.left;
  await hotlist.expectStarred(false);

  const star = await hotlist.starBox();
  await hotlist.open();
  await hotlist.expectAtStar(star);
  await hotlist.expectItems(["Add current folder", "Manage bookmarks…"]);
  await hotlist.choose("Add current folder");
  await expect(app.notice).toHaveText("Bookmark added.");
  await hotlist.expectStarred(true);
  // The other panel's folder is not bookmarked.
  await app.right.hotlist.expectStarred(false);

  await hotlist.open();
  await hotlist.expectItems(["/work/src", "Remove current folder", "Manage bookmarks…"]);
  await hotlist.choose("Remove current folder");
  await expect(app.notice).toHaveText("Bookmark removed.");
  await hotlist.expectStarred(false);
});

test("a bookmark opens in the panel whose star was used; Ctrl+D opens the active panel's hotlist", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.right.hotlist.open();
  await app.right.hotlist.choose("Add current folder");
  await app.right.hotlist.expectStarred(true);

  // The left panel's star lists the same bookmarks and opens them there.
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.left.hotlist.open();
  await app.left.hotlist.choose("/work/dst");
  await app.left.expectFolder("dst");
  await app.left.hotlist.expectStarred(true);

  // Ctrl+D: the active (left) panel's hotlist at its star, kept from the browser's own Ctrl+D.
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.left.list.focus();
  const star = await app.left.hotlist.starBox();
  expect(await app.pressIsKeptFromBrowser("Control+d")).toBe(true);
  await app.left.hotlist.expectAtStar(star);
  await app.left.hotlist.expectItems(["/work/dst", "Add current folder", "Manage bookmarks…"]);
  await app.left.hotlist.choose("Manage bookmarks…");
  await expect(app.dialog("Bookmarks")).toBeVisible();
});
