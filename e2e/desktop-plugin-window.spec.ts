import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/test.ts";
import { writeScreensFile, writeViewerFiles } from "./fixtures/work-root.ts";
import { BoardPage } from "./pages/board-page.ts";
import { CoreTraffic } from "./pages/core-traffic.ts";
import { DescribedScreen } from "./pages/described-screen.ts";
import { DetachedWindow } from "./pages/detached-window.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PluginsPage } from "./pages/plugins-page.ts";
import { ViewerPlace } from "./pages/viewer-place.ts";

/**
 * The tab of a plugin in a window of its own (ADR-0038, amendment of 2026-12-26): what the user was doing goes along both
 * ways, and what the plugin leads to (previews, questions, jobs, messages) shows in the window.
 */
const TRACKS = "Tracks";
const MESSAGES = "/plugins/sample-screens/screens/sample-screens.library/messages";
const COPYING = "Copy to other.screens";

// The app's window looks at times whether the other one is still there.
test.use({ realClock: true, viewport: { width: 1600, height: 900 } });

test.beforeEach(() => writeScreensFile());

/** The screen `name` in a window of its own, after `before` was done with it in the panel. */
async function moved(
  app: FdashApp,
  mainPage: Page,
  name: string,
  before: (screen: DescribedScreen) => Promise<void> = () => Promise.resolve(),
) {
  const screen = new DescribedScreen(mainPage, name);
  await app.open();
  await screen.openFromList(app);
  await before(screen);
  const window = await DetachedWindow.openFromHeader(app, mainPage, name);
  const inWindow = new DescribedScreen(window.page, name);
  await expect(inWindow.root).toBeVisible();
  await expect(screen.root).toBeHidden();
  return { screen, window, inWindow };
}

test("a described screen moves with its changes, its cursor and a refused text, and back", async ({
  page,
}) => {
  // The details stand beside the list in half of the window.
  await page.setViewportSize({ width: 2400, height: 900 });
  const app = new FdashApp(page);
  const { screen, window, inWindow } = await moved(app, page, "Library", async (library) => {
    await library.cell(TRACKS, "Track 0").click();
    await library.typeInDetails("Track 0", "Artist", "Somebody");
    await library.press(TRACKS, "ArrowDown", "F2");
    await library.editor(TRACKS, "Title").fill("bad");
    await library.editor(TRACKS, "Title").press("Enter");
    await library.expectProblem(TRACKS, "Not this one.");
    await expect(library.details("Track 2")).toBeVisible();
  });
  await expect(window.page).toHaveTitle("Library - fdash");
  await app.tabMoves.expectNames(app.right.tabs, ["Roots"]);
  await inWindow.expectText("1 changed, 1 ticked");
  await expect(inWindow.row(TRACKS, "Track 0")).toContainText("Somebody");
  await inWindow.expectProblem(TRACKS, "Not this one.");
  await expect(inWindow.details("Track 2")).toBeVisible();
  // The cursor goes on from where it was.
  await inWindow.press(TRACKS, "ArrowDown");
  await expect(inWindow.details("Track 3")).toBeVisible();

  await window.attachBack("Library");
  await window.expectClosed();
  await app.tabMoves.expectNames(app.right.tabs, ["Roots", "Library"]);
  await expect(screen.details("Track 3")).toBeVisible();
  await screen.expectText("1 changed, 1 ticked");
  await screen.expectProblem(TRACKS, "Not this one.");
});

test("an undo brings no text of another record back, in the window or after a move that failed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 2400, height: 900 });
  const app = new FdashApp(page);
  const library = new DescribedScreen(page, "Library");
  await app.open();
  await library.openFromList(app);
  await library.cell(TRACKS, "Track 0").click();
  await expect(library.details("Track 0")).toBeVisible();
  // Typed over the title of the row before, whose text the browser would bring back.
  const held = await new CoreTraffic(page).holdRequests(MESSAGES);
  await library.press(TRACKS, "ArrowDown");
  await library.typeOver("Title", "x");
  await held.expectHeld();
  await held.release();
  await expect(library.details("x")).toBeVisible();

  await DetachedWindow.closedTooEarly(app, page, "Library");
  await library.undoIn("Title");
  await library.expectInDetails("x", "Title", "x");
  await library.expectText("1 changed, 1 ticked");

  const window = await DetachedWindow.openFromHeader(app, page, "Library");
  const inWindow = new DescribedScreen(window.page, "Library");
  await expect(inWindow.details("x")).toBeVisible();
  await inWindow.undoIn("Title");
  await inWindow.expectInDetails("x", "Title", "x");
  await inWindow.typeOver("Title", "y");
  await inWindow.undoIn("Title");
  await inWindow.expectInDetails("x", "Title", "x");
});

test("a text still being typed comes back with the tab", async ({ page }) => {
  const app = new FdashApp(page);
  const { screen, window, inWindow } = await moved(app, page, "Backup", (backup) =>
    backup.field("Name of the copy").fill("typed.screens"),
  );
  await expect(inWindow.field("Name of the copy")).toHaveValue("typed.screens");
  await inWindow.field("Name of the copy").fill("again.screens");
  await inWindow.field("Note").fill("bad");
  await window.attachBack("Backup");
  await window.expectClosed();
  await expect(screen.field("Name of the copy")).toHaveValue("again.screens");
  // The plugin refused it, so only the window had it.
  await screen.expectRefused("Note", "bad", "Not this one.");
});

test("the preview, the job and its question show in the window and not in the app's", async ({ page }) => {
  const app = new FdashApp(page);
  const { window, inWindow } = await moved(app, page, "Backup");
  await inWindow.field("Name of the copy").fill("other.screens");
  await inWindow.button("Back up").click();
  await window.app.plugins.runOpenedPlanInTime(COPYING);
  await inWindow.expectText("Copy: succeeded.");
  await expect(app.left.row("other.screens")).toBeVisible();

  await inWindow.button("Back up").click();
  await window.app.plugins.runOpenedPlanInTime(COPYING);
  await expect(window.app.conflict.dialog).toBeVisible();
  await expect(app.conflict.dialog).toBeHidden();
  await expect(app.plugins.plan(COPYING)).toBeHidden();
  await window.app.conflict.answer("Keep both");
  await inWindow.expectText("Copy: succeeded.");
  await expect(app.left.row("other (2).screens")).toBeVisible();
});

test("a preview goes on in the panel the tab went back to", async ({ page }) => {
  const app = new FdashApp(page);
  const { screen, window, inWindow } = await moved(app, page, "Backup");
  await inWindow.field("Name of the copy").fill("other.screens");
  await inWindow.button("Back up").click();
  await window.app.plugins.cancelPlan(COPYING);
  await window.attachBack("Backup");
  await window.expectClosed();
  await screen.button("Back up").click();
  await app.plugins.runOpenedPlanInTime(COPYING);
  await screen.expectText("Copy: succeeded.");
});

test("what needs the panels is refused, and the user is told", async ({ page }) => {
  const app = new FdashApp(page);
  const { window, inWindow } = await moved(app, page, "Backup");
  await inWindow.button("Show the file").click();
  await window.expectMessage("This does not work in a window of its own");
});

test("a plugin that is switched off is gone from its window, and back when it is on", async ({ page }) => {
  const app = new FdashApp(page);
  const plugins = new PluginsPage(page);
  const { inWindow } = await moved(app, page, "Backup");
  await app.openSettings();
  await app.settings.openPlugins();
  await plugins.setEnabled("Sample screens", false);
  await inWindow.expectMissing();
  await plugins.setEnabled("Sample screens", true);
  await expect(inWindow.field("Name of the copy")).toHaveValue("copy.screens");
});

test("closing the window closes the tab", async ({ page }) => {
  const app = new FdashApp(page);
  const { window } = await moved(app, page, "Backup");
  await window.close();
  await new ViewerPlace(page).expectNoneDetached();
  await app.tabMoves.expectNames(app.right.tabs, ["Roots"]);
  await app.history.reload();
  await app.left.expectFolder("screens");
  await app.tabMoves.expectNames(app.right.tabs, ["Roots"]);
});

test("the tab is back with what it saved when the app's window is loaded again", async ({ page }) => {
  const app = new FdashApp(page);
  const { screen, window, inWindow } = await moved(app, page, "Backup");
  await inWindow.field("Name of the copy").fill("kept.screens");
  await screen.expectSaved("kept.screens");
  await app.history.reload();
  await window.expectClosed();
  await app.tabMoves.expectNames(app.right.tabs, ["Roots", "Backup"]);
  await app.right.tab("Backup").click();
  await expect(screen.field("Name of the copy")).toHaveValue("kept.screens");
});

test("a window that is loaded again opens its screen again", async ({ page }) => {
  const app = new FdashApp(page);
  const { screen, window, inWindow } = await moved(app, page, "Backup");
  await inWindow.field("Name of the copy").fill("kept.screens");
  await screen.expectSaved("kept.screens");
  await window.page.reload();
  await expect(inWindow.field("Name of the copy")).toHaveValue("kept.screens");
  await app.tabMoves.expectNames(app.right.tabs, ["Roots"]);
});

test("a plugin's own page has its state, its forms and its plans in the window, and goes back", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const board = new BoardPage(page);
  writeViewerFiles();
  await app.open();
  await app.left.goTo("/work/texts");
  await app.left.expectFolder("texts");
  await app.left.click("hello.txt");
  await app.left.list.press("Shift+F10");
  await app.menus.choose("File actions", "Open the board");
  await board.expectOpen();
  await board.save();
  const window = await DetachedWindow.openFromHeader(app, page, "Board");
  const inWindow = new BoardPage(window.page);
  await inWindow.expectOpen();
  await inWindow.expectStarted("unknown", 1);
  await inWindow.expectHeaderButtons(["Attach back"]);
  await inWindow.ask();
  await window.app.plugins.fillField("Name the shelf", "Shelf name", "from-window");
  await window.app.plugins.confirmForm("Name the shelf");
  // The plan always has this title.
  await window.app.plugins.runOpenedPlanInTime("Create from-form");
  await expect(app.left.row("from-window")).toBeVisible();
  await inWindow.save();
  await window.attachBack("Board");
  await window.expectClosed();
  await board.expectOpen();
  await board.expectStarted("unknown", 2);
});
