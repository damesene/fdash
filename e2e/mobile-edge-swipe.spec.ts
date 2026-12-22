import { LEFT_EDGE_SWIPE_PX } from "../packages/web-core/src/gestures/gesture-constants.ts";
import { expect, test } from "./fixtures/test.ts";
import { writeManyFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The edge swipe on a phone (the feature module `edge-swipe`, owner decisions 2026-12-21 and
 * 2026-12-22): a swipe to the right that starts in the left edge zone pulls in the places drawer
 * ("Bookmarks") over any tab.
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

test("a swipe from the left edge opens the drawer over a middle and the last tab", async ({ page }) => {
  const app = new FdashApp(page);
  await openThreeTabs(app);
  await app.single.swipeFromLeftEdge();
  await app.single.places.expectOpen(true);
  await app.single.places.list.expectGroup("Roots", ["media", "archive", "work"]);
  // Tapping a tab closes the drawer and shows that tab; the tabs are as they were.
  await app.single.tapTab("dst");
  await app.single.expectFolder("dst");
  await app.single.places.expectOpen(false);
  await app.single.expectTabNames(["many", "src", "dst", "Roots"]);
  await app.single.swipeFromLeftEdge();
  await app.single.places.expectOpen(true);
  // Pushing it away shows the tab it was opened over, and no other on the way.
  await app.single.places.swipeClosed();
  await app.single.places.expectOpen(false);
  await app.single.expectShownTabStays("dst");
});

test("the drawer follows a finger from the left edge, then opens or springs back", async ({ page }) => {
  const app = new FdashApp(page);
  await openThreeTabs(app);
  // Past a quarter of its width: the drawer is drawn over the tab, in step with the finger.
  const far = await app.single.places.dragFromLeftEdge(await app.single.listMiddleY(), 0.4);
  expect(far.box).not.toBeNull();
  const { x, width } = far.box ?? { x: 0, width: 0 };
  expect(Math.abs(x - (far.moved - width))).toBeLessThan(width * 0.1);
  await far.release();
  await app.single.places.expectOpen(true);
  // Less than a quarter, slowly: it springs back, and the tab under it never changed.
  await app.single.tapTab("src");
  await app.single.expectFolder("src");
  const short = await app.single.places.dragFromLeftEdge(await app.single.listMiddleY(), 0.15);
  expect(short.box).not.toBeNull();
  await short.release();
  await app.single.places.expectOpen(false);
  await app.single.expectSettled();
  await expect(app.single.activeTab).toHaveAccessibleName("src");
});

test("a swipe 1 px inside the left edge zone opens the drawer and 1 px outside turns the page", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.single.tapTab("src");
  await app.single.expectFolder("src");
  await app.single.swipeFromEdge("left", LEFT_EDGE_SWIPE_PX - 1);
  await app.single.places.expectOpen(true);
  await app.single.tapTab("src");
  await app.single.expectFolder("src");
  await app.single.places.expectOpen(false);
  await app.single.swipeFromEdge("left", LEFT_EDGE_SWIPE_PX + 1);
  await expect(app.single.activeTab).toHaveAccessibleName("many");
  await app.single.expectSettled();
  await app.single.places.expectOpen(false);
});
