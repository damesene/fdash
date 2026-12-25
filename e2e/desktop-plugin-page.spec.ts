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
