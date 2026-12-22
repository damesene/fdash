import { LEFT_EDGE_SWIPE_PX } from "../packages/web-core/src/gestures/gesture-constants.ts";
import { expect, test } from "./fixtures/test.ts";
import { writeManyFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The edge swipe on a phone (the feature module `edge-swipe`, owner decision 2026-12-21): a swipe
 * to the right that starts in the left edge zone brings in the "Bookmarks" page from any tab.
 */

test.beforeEach(() => {
  writeManyFiles("many", 80);
});

/** Tabs "many" (shown) and "src" after it. */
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

test("a swipe 1 px inside the left edge zone opens Bookmarks and 1 px outside turns the page", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.single.tapTab("src");
  await app.single.expectFolder("src");
  await app.single.swipeFromEdge("left", LEFT_EDGE_SWIPE_PX - 1);
  await app.single.expectSettled();
  await app.single.expectPlacesPageShown(true);
  await app.single.tapTab("src");
  await app.single.expectFolder("src");
  await app.single.swipeFromEdge("left", LEFT_EDGE_SWIPE_PX + 1);
  await expect(app.single.activeTab).toHaveAccessibleName("many");
  await app.single.expectSettled();
});
