import type { Page } from "@playwright/test";
import { installCopy, type PluginCopy, removeCopies, restartCore } from "./fixtures/installed-copy.ts";
import { expect, test } from "./fixtures/test.ts";
import { writeScreensFile, writeViewerFiles } from "./fixtures/work-root.ts";
import { BoardPage } from "./pages/board-page.ts";
import { DescribedScreen } from "./pages/described-screen.ts";
import { DetachedWindow } from "./pages/detached-window.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PluginsPage } from "./pages/plugins-page.ts";

/**
 * What becomes of the windows with a plugin's tab when the plugin is updated, switched off or removed, and when the connection
 * is lost (docs/architecture/detached-windows.md).
 */
const NAME = "Name of the copy";
const SHELF_FILE = "sample.shelf";
const SCREENS: PluginCopy = {
  of: "sample-screens",
  id: "e2e-copy-screens",
  texts: { "'.screens'": "'.shelf'", '"Sample screens"': '"Copied screens"' },
};
const BOARD: PluginCopy = {
  of: "e2e-board",
  id: "e2e-copy-board",
  texts: { "Open the board": "Open the copied board", "E2E board": "Copied board" },
};
const COPIES = [SCREENS, BOARD];
/** How the newer version of each differs. */
const NEWER = { screens: { '"Back up"': '"Back up now"' }, board: { ">Fail<": ">Fail again<" } };

test.use({ realClock: true, viewport: { width: 1600, height: 900 } });

/** A described screen and a page, each in a window of its own. */
async function twoWindows(app: FdashApp, mainPage: Page, board: string, file?: string) {
  const screen = new DescribedScreen(mainPage, "Backup");
  await screen.openFromList(app, file);
  const screenWindow = await DetachedWindow.openFromHeader(app, mainPage, "Backup");
  const inWindow = new DescribedScreen(screenWindow.page, "Backup");
  await expect(inWindow.root).toBeVisible();
  await app.left.goTo("/work/texts");
  await app.left.expectFolder("texts");
  await app.left.click("hello.txt");
  await app.left.list.press("Shift+F10");
  await app.menus.choose("File actions", board);
  await new BoardPage(mainPage).expectOpen();
  const boardWindow = await DetachedWindow.openFromHeader(app, mainPage, "Board");
  const boardInWindow = new BoardPage(boardWindow.page);
  await boardInWindow.expectOpen();
  return { screen, screenWindow, inWindow, boardWindow, boardInWindow };
}

test("a window without connection keeps what is typed and goes on when it is back", async ({ page }) => {
  const app = new FdashApp(page);
  writeViewerFiles();
  writeScreensFile();
  const connection = await app.traffic.interceptEverything();
  await app.open();
  const { inWindow, screenWindow, screen, boardWindow, boardInWindow } = await twoWindows(
    app,
    page,
    "Open the board",
  );
  await inWindow.field(NAME).fill("before.screens");
  await screen.expectSaved("before.screens");
  await connection.lose();
  for (const window of [screenWindow, boardWindow]) await window.expectMessage("Connection lost");
  await inWindow.field(NAME).fill("meanwhile.screens");
  // The state of a page goes to the app's window, which needs no core for it.
  await boardInWindow.save();
  await boardInWindow.startTask("Propose");
  await boardInWindow.expectCallRefused("IO_ERROR");
  connection.restore();
  await screen.expectSaved("meanwhile.screens");
  await expect(inWindow.field(NAME)).toHaveValue("meanwhile.screens");
  await inWindow.button("Back up").click();
  await screenWindow.app.plugins.runOpenedPlanInTime("Copy to meanwhile.screens");
  await inWindow.expectText("Copy: succeeded.");
  await boardInWindow.startTask("Propose");
  await expect(boardWindow.app.plugins.plan("Create from-board")).toBeVisible();
  // The page was not loaded again.
  await boardInWindow.expectStarted(1, 0);
});

test("a text that cannot be sent is not lost when the app's window is loaded again", async ({ page }) => {
  const app = new FdashApp(page);
  writeScreensFile();
  const connection = await app.traffic.interceptEverything();
  await app.open();
  const screen = new DescribedScreen(page, "Backup");
  await screen.openFromList(app);
  const window = await DetachedWindow.openFromHeader(app, page, "Backup");
  const inWindow = new DescribedScreen(window.page, "Backup");
  await inWindow.field(NAME).click();
  await connection.lose();
  await window.expectMessage("Connection lost");
  await inWindow.field(NAME).fill("unsent.screens");
  await window.staysWhenAsked(async () => void (await page.reload()));
  await expect(inWindow.field(NAME)).toHaveValue("unsent.screens");
});

test("a plugin that is switched off takes its screen along, and fdash tells what it had not stored", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const plugins = new PluginsPage(page);
  writeViewerFiles();
  writeScreensFile();
  await app.open();
  const { inWindow, screenWindow, boardInWindow } = await twoWindows(app, page, "Open the board");
  await inWindow.field("Note").fill("bad");
  await inWindow.expectRefused("Note", "bad", "Not this one.");
  await boardInWindow.save();
  await app.openSettings();
  await app.settings.openPlugins();
  await plugins.setEnabled("Sample screens", false);
  await plugins.setEnabled("E2E board", false);
  await inWindow.expectMissing();
  await screenWindow.expectMessage("This was not stored in “Note”: bad");
  await boardInWindow.expectMissing();
  await plugins.setEnabled("Sample screens", true);
  await plugins.setEnabled("E2E board", true);
  await expect(inWindow.field(NAME)).toHaveValue("copy.screens");
  await boardInWindow.expectStarted("unknown", 1);
});

test.describe("a plugin that is installed", () => {
  test.describe.configure({ timeout: 180_000 });

  test.beforeEach(async ({ request }) => {
    writeViewerFiles();
    writeScreensFile(SHELF_FILE);
    for (const copy of COPIES) await installCopy(request, copy, "1.0.0");
    await restartCore(request);
  });

  test.afterEach(async ({ request }) => {
    await removeCopies(request, COPIES);
    await restartCore(request);
  });

  test("comes back to its panel when fdash restarts for its update, and is gone when it is removed", async ({
    page,
    request,
  }) => {
    const app = new FdashApp(page);
    await app.open();
    const { screen, screenWindow, inWindow, boardWindow, boardInWindow } = await twoWindows(
      app,
      page,
      "Open the copied board",
      SHELF_FILE,
    );
    await inWindow.field(NAME).fill("kept.screens");
    await screen.expectSaved("kept.screens");
    await boardInWindow.save();
    await installCopy(request, SCREENS, "1.0.1", NEWER.screens);
    await installCopy(request, BOARD, "1.0.1", NEWER.board);
    await restartCore(request);
    for (const window of [screenWindow, boardWindow]) await window.expectClosed();
    await app.tabMoves.expectNames(app.right.tabs, ["Roots", "Board", "Backup"]);
    await app.right.tab("Backup").click();
    await expect(screen.button("Back up now")).toBeVisible();
    await expect(screen.field(NAME)).toHaveValue("kept.screens");
    const board = new BoardPage(page);
    await app.right.tab("Board").click();
    await expect(board.button("Fail again")).toBeVisible();
    await board.expectStarted("unknown", 1);

    await removeCopies(request, COPIES);
    await restartCore(request);
    await app.right.tab("Backup").click();
    await screen.expectMissing();
    await app.right.tab("Board").click();
    await board.expectMissing();
  });

  test("goes on in its window in the newer version when nobody heard of the restart", async ({
    page,
    request,
  }) => {
    const app = new FdashApp(page);
    const connection = await app.traffic.interceptEverything();
    await app.open();
    const { screenWindow, inWindow, boardInWindow } = await twoWindows(
      app,
      page,
      "Open the copied board",
      SHELF_FILE,
    );
    await inWindow.field("Note").fill("bad");
    await inWindow.expectRefused("Note", "bad", "Not this one.");
    await boardInWindow.save();
    await connection.lose();
    await screenWindow.expectMessage("Connection lost");
    await inWindow.field(NAME).fill("meanwhile.screens");
    await installCopy(request, SCREENS, "1.0.1", NEWER.screens);
    await installCopy(request, BOARD, "1.0.1", NEWER.board);
    await restartCore(request);
    connection.restore();
    await expect(inWindow.button("Back up now")).toBeVisible({ timeout: 20_000 });
    await expect(inWindow.field(NAME)).toHaveValue("meanwhile.screens");
    // The new version was asked too, and the text still stands in its field with the reason.
    await inWindow.expectRefused("Note", "bad", "Not this one.");
    await expect(boardInWindow.button("Fail again")).toBeVisible();
    await boardInWindow.expectStarted("unknown", 1);
  });
});
