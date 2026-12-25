import { expect, test } from "./fixtures/test.ts";
import { writeViewerFiles } from "./fixtures/work-root.ts";
import { BoardPage } from "./pages/board-page.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * A plugin's page in a tab of its own (ADR-0038): its command opens it in the inactive panel with what is
 * marked, Escape stays with the page, and after a reload it has what it saved in place of the files.
 */
const FILE_MENU = "File actions";

async function openBoard(app: FdashApp, board: BoardPage): Promise<void> {
  writeViewerFiles();
  await app.open();
  await app.left.goTo("/work/texts");
  await app.left.expectFolder("texts");
  await app.left.click("app.log", ["Control"]);
  await app.left.click("hello.txt", ["Control"]);
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Open the board");
  await board.expectOpen();
}

test("a command opens the page in the other panel with the marked files, and Escape is the page's", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const board = new BoardPage(page);
  await openBoard(app, board);
  await board.expectFiles(["app.log", "hello.txt"]);
  await board.expectStarted(2, 0);
  await app.left.expectFolder("texts");
  await expect(app.right.tab("Board")).toHaveAttribute("aria-selected", "true");
  await board.expectFocused();
  await board.press("Escape");
  await board.expectEscapes(1);
  await board.expectOpen();
  await board.expectReadRefused("UNSUPPORTED");
  await board.close();
  await board.expectHidden();
  await expect(app.right.tab("Board")).toHaveCount(0);
});

test("after a reload the page has its state, or is told that its files are not known", async ({ page }) => {
  const app = new FdashApp(page);
  const board = new BoardPage(page);
  await openBoard(app, board);
  await page.reload();
  await board.expectOpen();
  await board.expectStarted("unknown", 0);
  await board.save();
  await page.reload();
  await board.expectOpen();
  await board.expectStarted("unknown", 1);
});

test("files dragged from the list are handed to the page and stay where they are", async ({ page }) => {
  const app = new FdashApp(page);
  const board = new BoardPage(page);
  await openBoard(app, board);
  await app.left.click("latin1.txt");
  const drag = await app.left.startDrag("latin1.txt");
  await drag.over(board.page);
  await drag.expectImage("Hand 1 item to the page");
  await drag.drop();
  await board.expectFiles(["app.log", "hello.txt", "latin1.txt"]);
  // Nothing was copied or moved, and the page was not loaded again.
  await board.expectStarted(2, 0);
  await expect(app.left.row("latin1.txt")).toBeVisible();
});

test("the plan of a page's task opens at once, and only its own job stays in the list", async ({ page }) => {
  const app = new FdashApp(page);
  const board = new BoardPage(page);
  await openBoard(app, board);
  await board.startTask("Propose");
  await expect(app.plugins.plan("Create from-board")).toBeVisible();
  await board.expectJobs(["task succeeded"]);
  await app.plugins.runPlan("Create from-board");
  await board.expectJobs(["task succeeded", "plan succeeded"]);
  await expect(app.left.row("from-board")).toBeVisible();
  await app.jobs.open();
  await app.jobs.expectStatus("Create from-board", "Done");
  await app.jobs.expectGone("Looking for a shelf");
});

test("a page's task that fails stays in the list and the page hears why", async ({ page }) => {
  const app = new FdashApp(page);
  const board = new BoardPage(page);
  await openBoard(app, board);
  await board.startTask("Fail");
  await board.expectJobs(["task failed"]);
  await app.jobs.open();
  await app.jobs.expectStatus("Failing on purpose", "Failed");
});
