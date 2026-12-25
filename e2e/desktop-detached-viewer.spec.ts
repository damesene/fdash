import { expect, test } from "./fixtures/test.ts";
import { writeViewerFiles } from "./fixtures/work-root.ts";
import { DetachedWindow } from "./pages/detached-window.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { ViewerPlace } from "./pages/viewer-place.ts";

/**
 * A viewer in a window of its own (ADR-0038): the tab leaves the strip when the window shows it, and
 * comes back by "Attach back" or when the app's window is loaded again. Closing the window closes the tab.
 */
const HELLO = "hello.txt";
const LARGE = "large.txt";
const TEXT_VIEWER = "Text viewer";
/** Far enough into `large.txt` that its second part has to be read first. */
const FAR = /"offset":5\d{5}\b/;

// The app's window looks at times whether the other one is still there.
test.use({ realClock: true });

async function view(app: FdashApp, file: string): Promise<void> {
  writeViewerFiles();
  await app.open();
  await app.left.goTo("/work/texts");
  await app.left.expectFolder("texts");
  await app.left.cursorTo(file);
  await app.left.list.press("F3");
  await app.viewers.expectOpen(file, TEXT_VIEWER);
  await app.viewers.expectPageFocused(file, TEXT_VIEWER);
}

test("a viewer moves to a new window with its place in the file, and back", async ({ page }) => {
  const app = new FdashApp(page);
  await view(app, LARGE);
  await app.viewers.scrollUntilShown(LARGE, "Line 20000 of the large file");
  const place = new ViewerPlace(page);
  await place.whenKept(FAR);
  // Off the file's end, which is not as far down in a higher window.
  const left = await place.whenKeptAfter(() => app.viewers.pressInPage(LARGE, TEXT_VIEWER, "PageUp"));

  const window = await DetachedWindow.open(app, page, LARGE);
  await window.viewers.expectOpen(LARGE, TEXT_VIEWER);
  await window.viewers.expectFillsWindow(LARGE);
  await expect(window.page).toHaveTitle(`${LARGE} - fdash`);
  await app.tabMoves.expectNames(app.right.tabs, ["Roots"]);
  await app.viewers.expectClosed(LARGE);
  await new ViewerPlace(window.page).expectAt(left);

  await window.attachBack(LARGE);
  await window.expectClosed();
  // Back in the panel it left, which is not the one of its list.
  await app.tabMoves.expectNames(app.right.tabs, ["Roots", LARGE]);
  await app.tabMoves.expectNames(app.left.tabs, ["texts"]);
  await app.viewers.expectOpen(LARGE, TEXT_VIEWER);
  await place.expectAt(left);
});

test("the header moves a viewer to a new window, whose own has only the way back; neither has an X", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await view(app, HELLO);
  await app.viewers.expectHeaderButtons(HELLO, ["Move to a new window"]);
  const window = await DetachedWindow.openFromHeader(app, page, HELLO);
  await window.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await window.viewers.expectHeaderButtons(HELLO, ["Attach back"]);
  await window.attachBack(HELLO);
  await window.expectClosed();
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);
});

test("Escape closes the window and its tab; F3 does nothing there", async ({ page }) => {
  const app = new FdashApp(page);
  await view(app, HELLO);
  const window = await DetachedWindow.open(app, page, HELLO);
  await window.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await window.viewers.pressInPage(HELLO, TEXT_VIEWER, "F3");
  await window.viewers.pressInHeader(HELLO, "F3");
  await window.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await window.closeWithEscape(HELLO);
  await new ViewerPlace(page).expectNoneDetached();
  await app.tabMoves.expectNames(app.right.tabs, ["Roots"]);
  await app.history.reload();
  await app.left.expectFolder("texts");
  await app.tabMoves.expectNames(app.right.tabs, ["Roots"]);
});

test("a window that is loaded again shows its tab again", async ({ page }) => {
  const app = new FdashApp(page);
  await view(app, HELLO);
  const window = await DetachedWindow.open(app, page, HELLO);
  await window.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await window.page.reload();
  await window.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await app.tabMoves.expectNames(app.right.tabs, ["Roots"]);
});

test("F5 is the browser's in the window, F3 is not", async ({ page }) => {
  const app = new FdashApp(page);
  await view(app, HELLO);
  const window = await DetachedWindow.open(app, page, HELLO);
  await window.viewers.expectOpen(HELLO, TEXT_VIEWER);
  // Playwright's keys do not reach the browser's own shortcuts, so the test asks who would get them.
  expect(await window.leavesToBrowser(HELLO, "F5")).toBe(true);
  expect(await window.leavesToBrowser(HELLO, "F3")).toBe(false);
});

test("a window without a tab says so", async ({ page }) => {
  await new FdashApp(page).open();
  for (const id of ["", "#unknown"]) await (await DetachedWindow.openWithoutTab(page, id)).expectEmpty();
});

test("the tab is back when the app's window is loaded again, and its window is closed", async ({ page }) => {
  const app = new FdashApp(page);
  await view(app, HELLO);
  const window = await DetachedWindow.open(app, page, HELLO);
  await window.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await app.tabMoves.expectNames(app.right.tabs, ["Roots"]);
  await app.history.reload();
  await window.expectClosed();
  await app.tabMoves.expectNames(app.right.tabs, ["Roots", HELLO]);
});

test("the tab stays and says why when the browser opens no window", async ({ page }) => {
  await page.addInitScript("window.open = () => null");
  const app = new FdashApp(page);
  await view(app, HELLO);
  await DetachedWindow.ask(app, HELLO);
  await expect(app.messages.region).toContainText("The browser blocked the new window");
  await app.viewers.expectOpen(HELLO, TEXT_VIEWER);
  await app.tabMoves.expectNames(app.right.tabs, ["Roots", HELLO]);
});

test("the menu of a folder's tab does not offer a window", async ({ page }) => {
  const app = new FdashApp(page);
  await view(app, HELLO);
  await app.left.tab("texts").click();
  await app.left.openTabMenu("texts");
  await app.menus.expectNoItem("Tab texts", "Move to a new window");
});
