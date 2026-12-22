import { expect, test } from "./fixtures/test.ts";
import { writeManyFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The places drawer on a phone (owner decision 2026-12-22): the places view ("Bookmarks") slides in
 * from the left over everything below the header instead of being a page before the first tab. A
 * swipe to the right on the first tab opens it, and so do its key and "Manage bookmarks…"; a swipe
 * back, the scrim, Back and Escape close it, and the tab under it is as it was.
 */

test.beforeEach(() => {
  writeManyFiles("many", 80);
});

/** Tabs "many" (shown, the first) and "src". */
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

test("a swipe back closes the drawer onto the same tab, scrolled and with its cursor as before", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.single.scrollListDown();
  await expect.poll(() => app.single.listScrollTop()).toBeGreaterThan(100);
  const scrolled = await app.single.listScrollTop();
  const cursor = await app.single.cursor();

  await app.single.swipeRight();
  await app.single.places.expectOpen(true);
  await app.single.places.expectWidth();
  await app.single.places.swipeClosed();
  await app.single.places.expectOpen(false);
  await app.single.expectShownTabStays("many");
  expect(await app.single.listScrollTop()).toBe(scrolled);
  await app.single.expectCursor(cursor);
});

test("the scrim, Back and Escape close the drawer and change nothing else", async ({ page }) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.single.swipeRight();
  await app.single.places.expectOpen(true);
  await app.single.places.tapScrim();
  await app.single.places.expectOpen(false);
  await app.single.expectShownTabStays("many");
  // The tap closed the drawer only: it reached no row of the list under the scrim.
  await app.single.expectFolder("many");
  await app.single.expectSelected([]);
  await app.single.places.expectNoDialog();

  await app.single.swipeRight();
  await app.single.places.expectOpen(true);
  await app.goBack();
  await app.single.places.expectOpen(false);
  // Back closed only the drawer: no folder history step.
  await app.single.expectFolder("many");
  await app.single.expectShownTabStays("many");

  await app.openPlaces();
  await app.press("Escape");
  await app.single.places.expectOpen(false);
  await app.single.expectFolder("many");
  await app.single.expectTabNames(["many", "src", "Roots"]);
});

test("while the drawer is open the path row, the status line and the action bar are out of reach", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTwoTabs(app);
  await app.openPlaces();
  await app.single.places.expectCovers([app.single.pathBar, app.single.status, app.single.actionBar]);
  // The header with the tabs stays in reach: a tap on a tab closes the drawer and shows it.
  await app.single.tapTab("src");
  await app.single.places.expectOpen(false);
  await app.single.expectFolder("src");
  await app.single.tapCrumb("src");
  await app.single.expectFolder("src");
});
