import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  EDGE_EXCLUSION_PX,
  LONG_PRESS_MS,
  PULL_TO_REFRESH_PX,
  VERTICAL_ANGLE_DEG,
} from "../packages/web-core/src/gestures/gesture-constants.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT, writeManyFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Every gesture threshold of brief 11.7 with real touch just inside and just outside it: the
 * direction lock angle, the screen edges, the pull distance and the long-press time. The exact
 * boundaries are unit tested in web-core (gesture-tracker.test.ts).
 */

test.beforeEach(() => {
  writeManyFiles("many", 80);
});

/** Tabs "many" (shown) and "src" after it. */
async function openTwoTabs(app: FdashApp): Promise<void> {
  await app.openSingle();
  await app.single.goTo("work:/many");
  await app.single.expectFolder("many");
  await app.single.newTab();
  await app.single.goTo("work:/src");
  await app.single.expectFolder("src");
  await app.single.tapTab("many");
  await app.single.expectFolder("many");
}

test("a swipe 5 degrees steeper than the lock angle turns no page; 5 degrees flatter does", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  // Steeper is vertical for the app (the browser's own pan-y lock may not scroll at this angle).
  await app.single.swipeAtAngle(VERTICAL_ANGLE_DEG + 5);
  await app.single.expectSettled();
  await expect(app.single.activeTab).toHaveAccessibleName("many");
  await app.single.swipeAtAngle(VERTICAL_ANGLE_DEG - 5);
  await expect(app.single.activeTab).toHaveAccessibleName("src");
  await app.single.expectSettled();
});

test("a swipe starting 1 px inside either screen edge is the system's, 1 px outside it turns the page", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.single.tapTab("src");
  await app.single.expectFolder("src");
  await app.single.swipeFromEdge("left", EDGE_EXCLUSION_PX - 1);
  await app.single.expectSettled();
  await expect(app.single.activeTab).toHaveAccessibleName("src");
  await app.single.swipeFromEdge("left", EDGE_EXCLUSION_PX + 1);
  await expect(app.single.activeTab).toHaveAccessibleName("many");
  await app.single.expectSettled();

  await app.single.swipeFromEdge("right", EDGE_EXCLUSION_PX - 1);
  await app.single.expectSettled();
  await expect(app.single.activeTab).toHaveAccessibleName("many");
  await app.single.swipeFromEdge("right", EDGE_EXCLUSION_PX + 1);
  await expect(app.single.activeTab).toHaveAccessibleName("src");
});

test("a pull 8 px short of the threshold does not refresh; a full pull does", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("work:/src");
  await app.single.expectFolder("src");
  await expect(app.single.rows).toHaveCount(3);
  writeFileSync(join(WORK_ROOT, "src", "new.txt"), "new");
  const listings = await app.traffic.countRequests("/fs/list");
  await app.single.pullToRefresh(PULL_TO_REFRESH_PX - 8);
  await app.single.expectSettled();
  expect(listings.count()).toBe(0);
  await expect(app.single.rows).toHaveCount(3);
  await app.single.pullToRefresh(PULL_TO_REFRESH_PX + 8);
  await expect(app.single.row("new.txt")).toBeVisible();
  expect(listings.count()).toBeGreaterThan(0);
});

test("a hold 150 ms short of a long-press is a tap, not a selection", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("work:/");
  await app.single.expectFolder("work");
  await app.single.holdRow("src", LONG_PRESS_MS - 150);
  // A tap opens the folder; a long-press would have selected it.
  await app.single.expectFolder("src");
  await app.single.expectSelected([]);
  await app.single.goTo("work:/");
  await app.single.expectFolder("work");
  await app.single.holdRow("src", LONG_PRESS_MS + 150);
  await app.single.expectSelected(["src"]);
  await app.single.expectFolder("work");
});
