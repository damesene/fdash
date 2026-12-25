import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMPUTER } from "./fixtures/run-folders.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT, writeViewerFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Viewers as tabs of the dual layout (ADR-0038): a viewer opens behind the tab it came from, Escape
 * and Back close it, F3 goes back and leaves it open. Its page is loaded once, whatever is shown
 * meanwhile. "Full window" lays it over the whole window, which the device remembers.
 */
const HELLO = "hello.txt";
const LOG = "app.log";
const TEXT_VIEWER = "Text viewer";
const LOG_VIEWER = "Log viewer";

async function openTexts(app: FdashApp): Promise<void> {
  writeViewerFiles();
  await app.open();
  await app.left.goTo("/work/texts");
  await app.left.expectFolder("texts");
}

async function view(app: FdashApp, file: string, viewer: string): Promise<void> {
  await app.left.cursorTo(file);
  await app.left.list.press("F3");
  await app.viewers.expectOpen(file, viewer);
  await app.viewers.expectPageFocused(file, viewer);
}

test("F3 goes back to the list and leaves the viewer open; F3 on the file shows the same page", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await app.tabMoves.expectNames(app.left.tabs, ["texts", HELLO]);
  await expect(app.viewers.textOf(HELLO)).toContainText("Hello from fdash");
  await app.viewers.markPage();

  await app.viewers.pressInPage(HELLO, TEXT_VIEWER, "F3");
  await app.viewers.expectBehind(HELLO, TEXT_VIEWER);
  await app.left.expectCursor(HELLO);
  await expect(app.left.list).toBeFocused();

  await view(app, HELLO, TEXT_VIEWER);
  await app.tabMoves.expectNames(app.left.tabs, ["texts", HELLO]);
  await app.viewers.expectSamePage();
});

test("the list is where it was scrolled to after a viewer and after another tab", async ({ page }) => {
  mkdirSync(join(WORK_ROOT, "long"));
  for (let index = 100; index < 400; index += 1) writeFileSync(join(WORK_ROOT, "long", `${index}.txt`), "");
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/long");
  await expect(app.left.status).toContainText("300");
  await app.mouse.wheelOver(app.left.row("103.txt"), 3000);
  await expect(app.left.row("103.txt")).toBeHidden();
  const names = await app.left.rowNames();
  const middle = names[Math.floor(names.length / 2)] ?? "";
  const before = await app.left.rowBox(middle);
  await app.left.openWithDoubleClick(middle);
  await app.viewers.expectOpen(middle, TEXT_VIEWER);
  await app.viewers.pressInHeader(middle, "Escape");
  await app.viewers.expectClosed(middle);
  await app.left.expectCursor(middle);
  expect(await app.left.rowBox(middle)).toEqual(before);

  await app.tabMoves.newTabButton(app.left.tabStrip).click();
  await app.left.goTo("/work");
  await app.left.tab("long").click();
  await app.left.expectCursor(middle);
  expect(await app.left.rowBox(middle)).toEqual(before);
});

test("a file dropped from the computer on a viewer opens nothing", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await expect(app.viewers.textOf(HELLO)).toContainText("Hello from fdash");
  await app.viewers.markPage();
  const address = page.url();
  mkdirSync(COMPUTER, { recursive: true });
  writeFileSync(join(COMPUTER, "dropped.txt"), "from the computer");
  await app.left.dropFromDisk(app.viewers.frameElement(HELLO, TEXT_VIEWER), [join(COMPUTER, "dropped.txt")]);
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await app.viewers.expectSamePage();
  expect(page.url()).toBe(address);
  expect(page.context().pages()).toHaveLength(1);
});

test("two viewers stay loaded while their tabs take turns", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await expect(app.viewers.textOf(HELLO)).toContainText("Hello from fdash");
  await app.viewers.markPage();
  await app.viewers.pressInPage(HELLO, TEXT_VIEWER, "F3");
  await view(app, LOG, LOG_VIEWER);
  await app.viewers.expectLogPage(LOG, "Log: app.log", "2026-12-21 started");

  await app.left.tab(HELLO).click();
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await app.viewers.expectBehind(LOG, LOG_VIEWER);
  await app.viewers.expectSamePage();
});

test("a viewer moved to the other panel keeps its page", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await expect(app.viewers.textOf(HELLO)).toContainText("Hello from fdash");
  await app.viewers.markPage();
  await app.tabMoves.drag(app.left.tab(HELLO), app.right.tab("Roots"), { side: "start" });
  await app.tabMoves.expectNames(app.right.tabs, [HELLO, "Roots"]);
  await app.tabMoves.expectNames(app.left.tabs, ["texts"]);
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await app.viewers.expectSamePage();
});

test("a reload shows the viewer again with the focus in its page, and Back closes it once", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await app.history.reload();
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await app.viewers.expectPageFocused(HELLO, TEXT_VIEWER);
  // The browser still holds the viewer's entry: it is taken over, not set a second time.
  await app.history.back();
  await app.viewers.expectClosed(HELLO);
  await app.left.expectFolder("texts");
  await app.left.expectCursor(HELLO);
});

test("Back leaves a locked viewer open", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await app.left.openTabMenu(HELLO);
  await app.menus.choose(`Tab ${HELLO}`, "Lock tab");
  await app.history.back();
  await app.viewers.expectBehind(HELLO, TEXT_VIEWER);
  await app.left.expectFolder("texts");
});

test("the keys of file operations do nothing while a viewer is the active tab", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  for (const key of ["F5", "F6", "F8", "Delete"]) await app.viewers.pressInHeader(HELLO, key);
  await app.viewers.expectNothingAsked();
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);
});

test("Tab goes from the header into the page and out of it to Close again", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await app.viewers.pressInHeader(HELLO, "Tab");
  await app.viewers.expectPageFocused(HELLO, TEXT_VIEWER);
  await app.viewers.leavePageWithTab(HELLO);
});

test("Full window covers the tabs, and the device opens the next viewer the same way", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await app.viewers.expectFullWindow(HELLO, false);
  await expect(app.viewers.textOf(HELLO)).toContainText("Hello from fdash");
  await app.viewers.markPage();
  await app.viewers.setFullWindow(HELLO, true);
  await app.viewers.expectPageFills();
  await app.viewers.expectSamePage();
  await app.viewers.expectCovers(app.left.tab("texts"));
  await app.viewers.pressInHeader(HELLO, "Escape");
  await app.viewers.expectClosed(HELLO);

  await view(app, LOG, LOG_VIEWER);
  await app.viewers.expectFullWindow(LOG, true);
  await app.viewers.setFullWindow(LOG, false);
  await app.tabMoves.expectNames(app.left.tabs, ["texts", LOG]);
});

// The viewer opens when the probe of the file's content answered; meanwhile the user goes on.
test("a dialog opened while the file is probed stays in front of the viewer and keeps the focus", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await app.viewers.setFullWindow(HELLO, true);
  await app.viewers.close(HELLO);

  const probe = await app.traffic.holdRequests("/fs/hints");
  await app.left.cursorTo(LOG);
  await app.left.list.press("F3");
  await probe.expectHeld();
  await app.left.list.press("F7");
  await app.fileDialog.expectOpen("New folder");
  await probe.release();
  await app.viewers.expectPage(LOG, LOG_VIEWER);
  await app.fileDialog.fillName("New folder", "in front");
  await app.fileDialog.expectFieldAndButtonsInView("New folder");
  await app.fileDialog.cancel("New folder");
  await app.viewers.expectOpen(LOG, LOG_VIEWER);
});

/** A pinned jobs panel, and a viewer opened over the whole window after it. */
async function viewOverPinnedJobs(app: FdashApp): Promise<void> {
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await app.viewers.setFullWindow(HELLO, true);
  await app.viewers.close(HELLO);
  await app.jobs.open();
  await app.jobs.togglePin();
  await view(app, HELLO, TEXT_VIEWER);
}

/** Neither the focus nor Escape reaches the jobs panel, which is back once the viewer is closed. */
async function expectJobsOutOfReach(app: FdashApp): Promise<void> {
  await expect(app.jobs.region).toHaveCount(0);
  await app.viewers.expectFocusStays(HELLO, "Shift+Tab", 6);
  await app.viewers.pressInHeader(HELLO, "Escape");
  await app.viewers.expectClosed(HELLO);
  await expect(app.jobs.region).toBeVisible();
}

// The jobs panel is drawn beside the layout, so what covers the layout must cover the panel too.
test("a pinned jobs panel is out of reach behind a full window viewer", async ({ page }) => {
  const app = new FdashApp(page);
  await viewOverPinnedJobs(app);
  await expectJobsOutOfReach(app);
});

test("a pinned jobs panel stays out of reach after the layout changed under the viewer", async ({ page }) => {
  const app = new FdashApp(page);
  await viewOverPinnedJobs(app);
  await page.setViewportSize({ width: 420, height: 800 });
  await app.viewers.expectPageFills();
  await page.setViewportSize({ width: 1280, height: 720 });
  await app.viewers.expectFullWindow(HELLO, true);
  await expectJobsOutOfReach(app);
});
