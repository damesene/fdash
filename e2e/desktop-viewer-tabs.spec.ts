import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMPUTER } from "./fixtures/run-folders.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT, writeViewerFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { KeyboardAccess } from "./pages/keyboard-access.ts";
import { ViewerFileDrag } from "./pages/viewer-file-drag.ts";
import { ViewerPlace } from "./pages/viewer-place.ts";

/**
 * Viewers as tabs of the dual layout (ADR-0038): a viewer opens in the panel opposite the list it came from,
 * Escape and Back close it, F3 goes back and leaves it open. Its page is loaded once, whatever is shown
 * meanwhile. Tab and Shift+Tab switch panels in a viewer as in a list.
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
  await app.left.expectFocused();
  await app.left.cursorTo(file);
  await app.left.list.press("F3");
  await app.viewers.expectOpen(file, viewer);
  await app.viewers.expectPageFocused(file, viewer);
}

/** The viewer is the last tab of the other panel; the list it came from is alone in its own. */
async function expectBeside(app: FdashApp, file: string): Promise<void> {
  await app.tabMoves.expectNames(app.left.tabs, ["texts"]);
  await app.tabMoves.expectNames(app.right.tabs, ["Roots", file]);
}

test("F3 goes back to the list and leaves the viewer open; F3 on the file shows the same page", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await expectBeside(app, HELLO);
  await expect(app.viewers.textOf(HELLO)).toContainText("Hello from fdash");
  await app.viewers.markPage();

  await app.viewers.pressInPage(HELLO, TEXT_VIEWER, "F3");
  await expect(app.left.list).toBeFocused();
  await app.left.expectCursor(HELLO);
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);

  await view(app, HELLO, TEXT_VIEWER);
  await expectBeside(app, HELLO);
  await app.viewers.expectSamePage();
});

test("the panel a viewer covered shows its tab again after Escape and after Back", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await app.right.goTo("/work/src");
  await app.right.expectFolder("src");
  await app.tabMoves.newTabButton(app.right.tabStrip).click();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.right.tab("src").click();
  await app.right.expectFolder("src");
  await app.left.click(HELLO);
  const leave = [() => app.viewers.pressInPage(HELLO, TEXT_VIEWER, "Escape"), () => app.history.back()];
  for (const close of leave) {
    await view(app, HELLO, TEXT_VIEWER);
    await app.tabMoves.expectNames(app.right.tabs, ["src", "dst", HELLO]);
    await app.left.expectFolder("texts");
    await close();
    await app.viewers.expectClosed(HELLO);
    await app.right.expectFolder("src");
    await app.left.expectFocused();
    await app.left.expectCursor(HELLO);
  }
});

test("F5 asks for the target while the other panel shows a viewer", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await app.viewers.pressInPage(HELLO, TEXT_VIEWER, "F3");
  await app.left.expectFocused();
  await app.left.list.press("F5");
  await app.picker.expectOpen("Copy to folder");
});

test("a viewer and the tab it covers outlast a visit to the single layout", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await page.setViewportSize({ width: 420, height: 800 });
  await app.viewers.expectPageFills();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expectBeside(app, HELLO);
  await app.left.expectFolder("texts");
  await app.viewers.close(HELLO);
  await app.tabMoves.expectNames(app.right.tabs, ["Roots"]);
  await app.left.expectFocused();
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
  await app.left.expectFolder("work");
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
  const files = new ViewerFileDrag(page);
  await files.watch();
  const address = page.url();
  mkdirSync(COMPUTER, { recursive: true });
  writeFileSync(join(COMPUTER, "dropped.txt"), "from the computer");
  await app.left.dropFromDisk(app.viewers.frameElement(HELLO, TEXT_VIEWER), [join(COMPUTER, "dropped.txt")]);
  await files.expectRefused();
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

  await app.right.tab(HELLO).click();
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
  await app.tabMoves.drag(app.right.tab(HELLO), app.left.tab("texts"), { side: "start" });
  await app.tabMoves.expectNames(app.left.tabs, [HELLO, "texts"]);
  await app.tabMoves.expectNames(app.right.tabs, ["Roots"]);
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

/** Far enough into `large.txt` that its second part has to be read first. */
const FAR = /"offset":5\d{5}\b/;

test("a key pressed in the text before it is where it was keeps the reader where they are", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const place = new ViewerPlace(page);
  await openTexts(app);
  await view(app, "large.txt", TEXT_VIEWER);
  await app.viewers.scrollUntilShown("large.txt", "Line 20000 of the large file");
  await place.whenKept(FAR);
  const reads = await app.traffic.holdRequests("/fs/cap");
  await app.history.reload();
  await reads.expectHeld();
  await app.viewers.pressInPage("large.txt", TEXT_VIEWER, "Home");
  await reads.release();
  await expect(app.viewers.statusOf("large.txt")).toHaveText(/^256 KiB of/);
  await place.expectAt(0);
});

test("the text viewer is where it was after a reload, and after its page was dropped", async ({ page }) => {
  const app = new FdashApp(page);
  const place = new ViewerPlace(page);
  await openTexts(app);
  const others = ["1.txt", "2.txt", "3.txt", "4.txt", "5.txt"];
  for (const name of others) writeFileSync(join(WORK_ROOT, "texts", name), name);
  await view(app, "large.txt", TEXT_VIEWER);
  await app.viewers.scrollUntilShown("large.txt", "Line 20000 of the large file");
  const left = await place.whenKept(FAR);
  await app.history.reload();
  await app.viewers.expectOpen("large.txt", TEXT_VIEWER);
  await place.expectAt(left);

  // More pages than stay loaded behind the one on screen: the first is dropped.
  await app.viewers.markPage();
  let shown = "large.txt";
  for (const file of others) {
    await app.viewers.pressInPage(shown, TEXT_VIEWER, "F3");
    await app.left.expectFocused();
    await view(app, file, TEXT_VIEWER);
    shown = file;
  }
  await app.right.tab("large.txt").click();
  await app.viewers.expectOpen("large.txt", TEXT_VIEWER);
  await app.viewers.expectOtherPage();
  await place.expectAt(left);
});

test("the place is kept in a text with Windows line ends and empty lines", async ({ page }) => {
  const app = new FdashApp(page);
  const place = new ViewerPlace(page);
  await openTexts(app);
  await view(app, "spaced.txt", TEXT_VIEWER);
  // The line at the top is another one of three each time, the empty ones among them.
  for (const pixels of [2000, 2020, 2040, 2060]) {
    const left = await place.whenKeptAfter(() => place.scrollTo(pixels));
    await app.history.reload();
    await app.viewers.expectOpen("spaced.txt", TEXT_VIEWER);
    await place.expectAt(left);
  }
});

test("Back leaves a locked viewer open", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await app.right.openTabMenu(HELLO);
  await app.menus.choose(`Tab ${HELLO}`, "Lock tab");
  await app.history.back();
  await app.left.expectFocused();
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);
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

for (const key of ["Tab", "Shift+Tab"]) {
  // Owner decision 2026-12-25: before, Tab went to the controls of the viewer.
  test(`${key} goes from a viewer to the list and back, from its page and from its header`, async ({
    page,
  }) => {
    const app = new FdashApp(page);
    await openTexts(app);
    await view(app, HELLO, TEXT_VIEWER);
    await app.viewers.pressInPage(HELLO, TEXT_VIEWER, key);
    await app.left.expectFocused();
    await app.left.expectCursor(HELLO);
    await app.left.cursorTo(LOG);
    await app.press(key);
    await app.viewers.expectPageFocused(HELLO, TEXT_VIEWER);
    await app.viewers.pressInHeader(HELLO, key);
    await app.left.expectFocused();
    await app.left.expectCursor(LOG);
    // The page is there to be used: its own keys and the viewer's work at once.
    await app.press(key);
    await app.viewers.pressInPage(HELLO, TEXT_VIEWER, "Escape");
    await app.viewers.expectClosed(HELLO);
  });
}

test("Alt+F10 goes to the buttons of a viewer's panel, which the arrows walk", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await app.viewers.pressInPage(HELLO, TEXT_VIEWER, "Alt+F10");
  await app.right.expectTabFocused("Roots");
  await app.press("ArrowLeft");
  await app.viewers.expectHeaderEndFocused(HELLO);
  await app.press("Escape");
  await app.viewers.expectPageFocused(HELLO, TEXT_VIEWER);
  await app.viewers.pressInPage(HELLO, TEXT_VIEWER, "Alt+F10");
  await app.right.expectTabFocused("Roots");
  await app.press("Tab");
  await app.left.expectFocused();
});

test("the walk through the buttons goes on after a dialog or a menu that one of them opened", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, LOG, LOG_VIEWER);
  // This test viewer hands no keys back, so from its header.
  await app.viewers.pressInHeader(LOG, "Alt+F10");
  await app.right.expectTabFocused("Roots");
  const button = app.viewers.switchButton(LOG);
  await new KeyboardAccess(page).tabTo(button, 12, "ArrowRight");
  await app.press("Enter");
  await expect(app.viewers.openWith(LOG)).toBeVisible();
  await app.press("Escape");
  await expect(app.viewers.openWith(LOG)).toBeHidden();
  await expect(button).toBeFocused();
  await app.press("Home");
  await app.right.expectTabFocused("Roots");
  await app.press("ArrowRight");
  await app.right.expectTabFocused(LOG);
  await app.press("Shift+F10");
  await app.menus.expectOpen(`Tab ${LOG}`);
  await app.press("Escape");
  await app.menus.expectClosed(`Tab ${LOG}`);
  await app.right.expectTabFocused(LOG);
  await app.press("Home", "ArrowLeft");
  await app.viewers.expectHeaderEndFocused(LOG);
  await app.press("Escape");
  await app.viewers.expectPageFocused(LOG, LOG_VIEWER);
});

test("with one panel Tab goes from the header into the page and out of it to the header again", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await view(app, HELLO, TEXT_VIEWER);
  await page.setViewportSize({ width: 420, height: 800 });
  await app.viewers.expectPageFills();
  await app.viewers.pressInHeader(HELLO, "Tab");
  await app.viewers.expectPageFocused(HELLO, TEXT_VIEWER);
  await app.viewers.leavePageWithTab(HELLO);
});

// The viewer opens when the probe of the file's content answered; meanwhile the user goes on.
test("a dialog opened while the file is probed stays in front of the viewer and keeps the focus", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTexts(app);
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
