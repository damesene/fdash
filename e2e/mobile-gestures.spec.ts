import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import {
  DEEP_PATH,
  LONG_FILE_NAME,
  WORK_ROOT,
  writeLongNames,
  writeManyFiles,
} from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Brief 11.7 items 3, 4, 10 and 11 on a phone: the direction lock, the left edge swipe to the
 * "Bookmarks" page (owner decision 2026-12-21), pull to refresh, compact rows, 44 px touch targets
 * and a list that never scrolls sideways; presses on empty space act on nothing (M4 review W-1,
 * W-6) and the layout of the parts (W-3 to W-5).
 */

test.beforeEach(() => {
  writeManyFiles("many", 80);
});

async function openTwoTabs(app: FdashApp): Promise<void> {
  await app.openSingle();
  await app.single.goTo("/work/many");
  await app.single.expectFolder("many");
  await app.single.newTab();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.tapTab("many");
  await app.single.expectFolder("many");
}

test("a mostly vertical gesture only scrolls the list, never turns the page", async ({ page }) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  expect(await app.single.listScrollTop()).toBe(0);
  await app.single.swipeDiagonallyUp();
  await expect.poll(() => app.single.listScrollTop()).toBeGreaterThan(100);
  await expect(app.single.activeTab).toHaveAccessibleName("many");
  await app.single.expectSettled();
});

/** Three tabs: many, src, dst; src (the middle one) is shown. */
async function openThreeTabs(app: FdashApp): Promise<void> {
  await openTwoTabs(app);
  await app.single.tapTab("src");
  await app.single.newTab();
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.expectTabNames(["many", "src", "dst", "Roots"]);
  await app.single.tapTab("src");
  await app.single.expectFolder("src");
}

test("a swipe from the left edge opens the Bookmarks page from a middle and the last tab", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openThreeTabs(app);
  await app.single.swipeFromLeftEdge();
  await app.single.expectPlacesPageShown(true);
  await app.single.placesPage.expectGroup("Roots", ["media", "archive", "work"]);
  // Tapping a tab leaves the page; the tabs are as they were.
  await app.single.tapTab("dst");
  await app.single.expectFolder("dst");
  await app.single.expectPlacesPageShown(false);
  await app.single.expectTabNames(["many", "src", "dst", "Roots"]);
  await app.single.swipeFromLeftEdge();
  await app.single.expectPlacesPageShown(true);
  // Swiping left from it goes straight back to the tab it was opened from (owner bug report
  // 2026-12-22; before, it showed the first tab).
  await app.single.swipeLeft();
  await expect(app.single.activeTab).toHaveAccessibleName("dst");
});

test("the Bookmarks page follows a finger from the left edge, then opens or springs back", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openThreeTabs(app);
  const width = app.viewportWidth();
  // Past a quarter of the width: the page is drawn left of the tab, in step with the finger.
  const far = await app.single.dragFromLeftEdge(0.4);
  expect(far.bookmarksX).not.toBeNull();
  expect(far.bookmarksX ?? 0).toBeGreaterThan(-width * 0.7);
  expect(far.bookmarksX ?? 0).toBeLessThan(-width * 0.5);
  await far.release();
  await app.single.expectPlacesPageShown(true);
  // Less than a quarter, slowly: it springs back to the tab.
  await app.single.tapTab("src");
  await app.single.expectFolder("src");
  const short = await app.single.dragFromLeftEdge(0.15);
  expect(short.bookmarksX).not.toBeNull();
  await short.release();
  await app.single.expectSettled();
  await expect(app.single.activeTab).toHaveAccessibleName("src");
  await app.single.expectPlacesPageShown(false);
});

test("a swipe from inside the screen on a middle tab turns to the previous tab", async ({ page }) => {
  const app = new FdashApp(page);
  await openThreeTabs(app);
  await app.single.swipeRight();
  await expect(app.single.activeTab).toHaveAccessibleName("many");
  await app.single.expectPlacesPageShown(false);
});

test("a swipe from the first tab opens the Bookmarks page from the edge and from inside", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.single.swipeFromLeftEdge();
  await app.single.expectPlacesPageShown(true);
  await app.single.tapTab("many");
  await app.single.expectFolder("many");
  await app.single.swipeRight();
  await app.single.expectPlacesPageShown(true);
});

test("a vertical scroll starting in the left edge zone scrolls the list and turns no page", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.single.tapTab("src");
  await app.single.tapTab("many");
  await app.single.expectFolder("many");
  expect(await app.single.listScrollTop()).toBe(0);
  await app.single.scrollListDownFromLeftEdge();
  await expect.poll(() => app.single.listScrollTop()).toBeGreaterThan(100);
  await expect(app.single.activeTab).toHaveAccessibleName("many");
  await app.single.expectSettled();
});

test("a tap and a long-press on a row in the left edge zone select it as before", async ({ page }) => {
  const app = new FdashApp(page);
  await openThreeTabs(app);
  // The zone lies on the row's type icon: a tap toggles the row's selection.
  await app.single.tapRowAtLeftEdge("a.txt");
  await app.single.expectSelected(["a.txt"]);
  await app.single.tapRowAtLeftEdge("a.txt");
  await app.single.expectSelected([]);
  await app.single.longPressRowAtLeftEdge("b.txt");
  await app.single.expectSelected(["b.txt"]);
  await expect(app.single.activeTab).toHaveAccessibleName("src");
  await app.single.expectPlacesPageShown(false);
});

test("a second finger during a swipe puts the page back, and tabs still turn it (M4-1)", async ({ page }) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.single.swipeHalfwayThenSecondFinger();
  await app.single.expectSettled();
  await expect(app.single.activeTab).toHaveAccessibleName("many");
  await app.single.tapTab("src");
  await app.single.expectFolder("src");
  await app.single.expectSettled();
});

test("pulling down at the top of the list refreshes it and says so; so does Refresh", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await expect(app.single.rows).toHaveCount(3);
  await app.messages.expectNone();
  writeFileSync(join(WORK_ROOT, "src", "new.txt"), "new");
  await app.single.pullToRefresh();
  await expect(app.single.row("new.txt")).toBeVisible();
  await app.messages.expectInfo("Reloaded /work/src");
  // The info goes after 5 s; the action bar's Refresh posts it again.
  await app.messages.expectNone();
  await app.single.action("Refresh");
  await app.messages.expectInfo("Reloaded /work/src");
});

test("rows are compact (36 px) with 44 px touch targets, and the list never scrolls sideways", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.single.checks.expectTouchTargets(app.single.rowTargets, "row");
  await app.single.checks.expectTouchTargets(app.single.rowIconTargets, "rowIcon");
  await app.single.checks.expectTouchTargets(app.single.actionTargets);
  await app.single.checks.expectTouchTargets(app.single.tabTargets);
  await app.single.checks.expectTouchTargets(app.single.headerTargets);
  await app.single.checks.expectPathRowHeight();
  await app.single.checks.expectTouchTargets(app.single.pathRowTargets, "pathRow");
  await app.single.checks.expectRootCrumbJoins("work");
  await app.single.checks.expectRootCrumbTarget();
  await app.single.checks.expectTouchTargets(app.single.newTabTarget);
  await app.single.action("More actions");
  await app.single.checks.expectTouchTargets(app.menus.items("More actions"));
  await app.menus.close("More actions");
  await app.single.expectNoHorizontalScroll();
  await app.single.expectCompactRow("file-001.txt");
});

test("the comfortable density of this device makes rows 44 px tall", async ({ page }) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.openSettings();
  await app.settings.chooseDensity("Comfortable");
  await app.settings.save();
  await app.single.checks.expectTouchTargets(app.single.rowTargets, "row", "comfortable");
  await app.single.checks.expectTouchTargets(app.single.rowIconTargets, "rowIcon", "comfortable");
  await app.single.checks.expectTouchTargets(app.single.actionTargets);
  await app.single.expectCompactRow("file-001.txt");
});

test("pulling to refresh works after switching away from a scrolled tab (W-2)", async ({ page }) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.single.scrollListDown();
  await expect.poll(() => app.single.listScrollTop()).toBeGreaterThan(100);
  await app.single.tapTab("src");
  await app.single.expectFolder("src");
  expect(await app.single.listScrollTop()).toBe(0);
  writeFileSync(join(WORK_ROOT, "src", "new.txt"), "new");
  await app.single.pullToRefresh();
  await expect(app.single.row("new.txt")).toBeVisible();
});

test("a long-press on empty list space or on the New tab button acts on nothing pressed before", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressRow("a.txt");
  await app.single.expectSelected(["a.txt"]);
  await app.press("Escape");
  await app.single.expectSelected([]);
  // W-1: the last row pressed was a.txt; the long-press is on no row.
  await app.single.longPressBlankSpace();
  await app.single.expectSelected([]);
  // The browsing bar (no selection mode): its list starts with these.
  await app.single.expectActions([
    "New folder",
    "Select all",
    "Sort",
    "Filter",
    "Refresh",
    "Copy to clipboard",
    "Cut to clipboard",
    "Rename",
    "More actions",
  ]);
  // W-6: the last tab pressed was src; "+" is no tab.
  await app.single.tapTab("src");
  await app.single.longPressNewTabButton();
  await app.menus.expectClosed("Tab src");
});

test("the parts sit in order, the header is one row and the path starts at the left", async ({ page }) => {
  const app = new FdashApp(page);
  writeLongNames();
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  for (const width of [app.viewportWidth(), 320]) {
    await app.resizeTo(width);
    await app.single.checks.expectOrder(app.single.list);
    await app.single.checks.expectOneRowHeader();
    await app.single.checks.expectPath(true);
  }
  // A path wider than the bar is cut at its start; the current folder stays in view (T-7: the
  // list of long names never scrolls sideways either).
  await app.single.goTo(DEEP_PATH);
  await app.single.expectFolder("fifth-level-folder");
  await expect(app.single.row(LONG_FILE_NAME)).toBeVisible();
  await app.single.checks.expectPath(false);
  await app.single.expectNoHorizontalScroll();
  await app.single.checks.expectTouchTargets(app.single.rowTargets, "row");
});

test("a path longer than the row scrolls sideways with a finger and never changes the tab", async ({
  page,
}) => {
  writeLongNames();
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo(DEEP_PATH);
  await app.single.expectFolder("fifth-level-folder");
  const tab = await app.single.activeTab.getAttribute("aria-label");
  await app.single.expectCrumbShown("fifth-level-folder", true);
  await app.single.expectCrumbShown("Roots", false);
  await app.single.swipePathUntilShown("Roots");
  await app.single.expectCrumbShown("Roots", true);
  await expect(app.single.activeTab).toHaveAccessibleName(tab ?? "");
  await app.single.expectFolder("fifth-level-folder");
});

test("the list and its rows draw no keyboard frame on a phone", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.expectNoKeyboardFrames();
});

test("tapping a crumb above keeps the deeper folders in the path row until another folder opens", async ({
  page,
}) => {
  writeLongNames();
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo(DEEP_PATH);
  await app.single.expectFolder("fifth-level-folder");
  const trail = ["Roots", "work", ...DEEP_PATH.split("/").slice(2)];
  await app.single.swipePathUntilShown("work");
  await app.single.tapCrumb("work");
  await app.single.expectFolder("work");
  await app.single.expectTrail(trail, "work");
  await app.single.tapCrumb("fourth");
  await app.single.expectFolder("fourth");
  await app.single.expectTrail(trail, "fourth");
  await app.single.goTo("/work/src");
  await app.single.expectTrail(["Roots", "work", "src"], "src");
});
