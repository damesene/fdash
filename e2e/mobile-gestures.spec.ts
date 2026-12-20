import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { clearJobs, clearUserData, resetWorkRoot, WORK_ROOT, writeManyFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Brief 11.7 items 3, 4, 10 and 11 on a phone: the direction lock, edge exclusion, pull to refresh,
 * compact rows, 44 px touch targets and a list that never scrolls sideways.
 */

test.beforeEach(async ({ request }) => {
  await clearJobs(request);
  await clearUserData(request);
  resetWorkRoot();
  writeManyFiles("many", 80);
});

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

test("a mostly vertical gesture only scrolls the list, never turns the page", async ({ page }) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  expect(await app.single.listScrollTop()).toBe(0);
  await app.single.swipeDiagonallyUp();
  await expect.poll(() => app.single.listScrollTop()).toBeGreaterThan(100);
  await expect(app.single.activeTab).toHaveAccessibleName("many");
  await app.single.expectSettled();
});

test("a gesture from the screen edge is left to the system", async ({ page }) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.single.tapTab("src");
  await app.single.expectFolder("src");
  await app.single.swipeFromLeftEdge();
  await app.single.expectSettled();
  await expect(app.single.activeTab).toHaveAccessibleName("src");
  // The same swipe starting inside the screen turns the page.
  await app.single.swipeRight();
  await expect(app.single.activeTab).toHaveAccessibleName("many");
});

test("pulling down at the top of the list refreshes it", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("work:/src");
  await app.single.expectFolder("src");
  await expect(app.single.rows).toHaveCount(3);
  writeFileSync(join(WORK_ROOT, "src", "new.txt"), "new");
  await app.single.pullToRefresh();
  await expect(app.single.row("new.txt")).toBeVisible();
});

test("rows are compact with 44 px touch targets, and the list never scrolls sideways", async ({ page }) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.single.expectTouchTargets(app.single.rowTargets);
  await app.single.expectTouchTargets(app.single.actionTargets);
  await app.single.expectTouchTargets(app.single.tabTargets);
  await app.single.expectNoHorizontalScroll();
  await app.single.expectCompactRow("file-001.txt");
});
