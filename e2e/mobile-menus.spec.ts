import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Brief 11.7 items 8, 9 and 12 on a phone: dragging the selection onto a tab, the tab menu and the
 * path bar menu opened by a long-press.
 */

test("drags the selection onto a tab and copies it there", async ({ page }) => {
  const app = new FdashApp(page);
  await app.recordVibrations();
  await app.openSingle();
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.newTab();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");

  await app.single.longPressRow("a.txt");
  await app.single.tapRowIcon("b.txt");
  await app.single.expectSelected(["a.txt", "b.txt"]);
  // A long-press on a selected item starts the drag; the tabs become drop targets.
  await app.single.dragRowToTab("b.txt", "dst");
  await app.fileDialog.expectOpen("Copy or move");
  await app.fileDialog.confirm("Copy or move", "Copy here");
  await app.fileDialog.expectClosed("Copy or move");
  await expect.poll(() => existsSync(join(WORK_ROOT, "dst", "b.txt"))).toBe(true);
  expect(readFileSync(join(WORK_ROOT, "dst", "a.txt"), "utf8")).toBe("A");
  // Haptic feedback on entering selection mode and on the drop.
  await app.expectVibrations(2);
});

test("a long-press on a tab header opens the tab menu", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressTab("src");
  await app.menus.expectItems("Tab src", [
    "Close tab",
    "Close other tabs",
    "Close all tabs",
    "Copy tab to other panel",
    "Duplicate tab",
    "Lock tab",
    "Set as home",
    "Save tab set",
    "Bookmark this folder",
  ]);
  await app.menus.choose("Tab src", "Bookmark this folder");
  await expect(app.notice).toHaveText("Bookmark added.");
  await app.single.longPressTab("src");
  await app.menus.choose("Tab src", "Save tab set");
  await app.tabSetDialog.save("Phone");

  await app.single.longPressTab("Roots");
  // The second panel's only tab cannot be closed.
  await app.menus.expectDisabled("Tab Roots", "Close tab");
  await app.press("Escape");
  await app.menus.expectClosed("Tab Roots");

  // Bookmarks and tab sets show on the "Bookmarks" page before the first tab.
  await app.single.tapTab("src");
  await app.single.swipeRight();
  await app.single.bookmarksPage.expectGroup("Bookmarks", ["/work/src"]);
  await app.single.bookmarksPage.expectGroup("Saved tab sets", ["Phone"]);
  await app.single.swipeLeft();

  await app.single.longPressTab("src");
  await app.menus.choose("Tab src", "Duplicate tab");
  await app.single.expectTabNames(["src", "src", "Roots"]);
});

test("a long-press on the path bar offers to edit or copy the path", async ({ page }) => {
  const app = new FdashApp(page);
  await app.allowClipboard();
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressPathBar();
  await app.menus.expectItems("Path", ["Edit path", "Copy path"]);
  await app.single.checks.expectTouchTargets(app.menus.items("Path"));
  await app.menus.choose("Path", "Edit path");
  await expect(app.single.pathField).toHaveValue("/work/src");
  await app.press("Escape");
  await app.single.longPressPathBar();
  await app.menus.choose("Path", "Copy path");
  await expect(app.notice).toHaveText("Path copied.");
  await app.expectClipboardText("/work/src");
  // The ⋮ button at the end of the breadcrumb row opens the same menu.
  await app.single.openPathMenu();
  await app.menus.expectItems("Path", ["Edit path", "Copy path"]);
  await app.menus.close("Path");
});
