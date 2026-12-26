import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT, writeViewerFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Viewers as tabs on a phone (ADR-0038): the viewer is a page of the pager like a folder, its tab
 * stands in the strip, and the bar with the actions of files makes room for it.
 */
const HELLO = "hello.txt";
const TEXT_VIEWER = "Text viewer";

async function openHello(app: FdashApp): Promise<void> {
  writeViewerFiles();
  await app.openSingle();
  await app.single.goTo("/work/texts");
  await app.single.expectFolder("texts");
  await app.single.tapRow(HELLO);
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);
}

test("a viewer has a tab, no action bar, and its page is there again after a visit to the list", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openHello(app);
  await expect(app.single.activeTab).toHaveAccessibleName(HELLO);
  await expect(app.single.actionBar).toHaveCount(0);
  await expect(app.viewers.textOf(HELLO)).toContainText("Hello from fdash");
  await app.viewers.markPage();

  await app.single.tapTab("texts");
  await app.viewers.expectBehind(HELLO, TEXT_VIEWER);
  await expect(app.single.actionBar).toBeVisible();
  await app.single.tapTab(HELLO);
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await app.viewers.expectSamePage();
});

test("the list is where it was scrolled to and is not loaded again when Back closes a viewer", async ({
  page,
}) => {
  mkdirSync(join(WORK_ROOT, "long"));
  for (let index = 100; index < 300; index += 1) writeFileSync(join(WORK_ROOT, "long", `${index}.txt`), "");
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/long");
  await app.single.expectFolder("long");
  await app.single.scrollListDown();
  const before = await app.single.listScrollTop();
  expect(before).toBeGreaterThan(0);
  const { name } = await app.single.shownRow(3);
  const listings = await app.traffic.countRequests("/fs/list/parts");
  await app.single.tapRow(name);
  await app.viewers.expectOpen(name, TEXT_VIEWER);
  await page.goBack();
  await app.viewers.expectClosed(name);
  await app.single.expectFolder("long");
  expect(await app.single.listScrollTop()).toBe(before);
  // The list stays loaded beside the viewer, so neither opening nor closing it reads the folder again.
  expect(listings.count()).toBe(0);
});

test("the places drawer lies over a viewer's page", async ({ page }) => {
  const app = new FdashApp(page);
  await openHello(app);
  await app.viewers.pressInHeader(HELLO, "Alt+b");
  await app.single.places.expectOpen(true);
  await app.single.places.expectCovers([app.viewers.frameElement(HELLO, TEXT_VIEWER)]);
});

test("after a reload Back closes the viewer", async ({ page }) => {
  const app = new FdashApp(page);
  await openHello(app);
  await page.reload();
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await page.goBack();
  await app.viewers.expectClosed(HELLO);
  await app.single.expectFolder("texts");
});

test("a swipe pages from a folder to the viewer beside it; over its page the finger belongs to the page", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openHello(app);
  await expect(app.viewers.textOf(HELLO)).toContainText("Hello from fdash");
  await app.single.swipeOver(app.viewers.frameElement(HELLO, TEXT_VIEWER), "right");
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await app.single.tapTab("texts");
  await app.single.expectFolder("texts");
  await app.single.swipeLeftOntoViewer();
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await expect(app.single.activeTab).toHaveAccessibleName(HELLO);
});

test("a phone does not offer a window for a viewer", async ({ page }) => {
  const app = new FdashApp(page);
  await openHello(app);
  await app.single.longPressTab(HELLO);
  await app.menus.expectItem(`Tab ${HELLO}`, "Duplicate tab");
  await app.menus.expectNoItem(`Tab ${HELLO}`, "Move to a new window");
});
