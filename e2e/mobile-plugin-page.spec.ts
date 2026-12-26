import { expect, test } from "./fixtures/test.ts";
import { writeViewerFiles } from "./fixtures/work-root.ts";
import { BoardPage } from "./pages/board-page.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/** A plugin's page on a phone (ADR-0038): a tab behind the list, which Back shows again and leaves open. */
const MORE = "More actions";

test("the page opens behind the list with the marked file; Back shows the list and the page stays", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const board = new BoardPage(page);
  writeViewerFiles();
  await app.openSingle();
  await app.single.goTo("/work/texts");
  await app.single.expectFolder("texts");
  await app.single.longPressRow("hello.txt");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "Open the board");
  await board.expectOpen();
  await board.expectFiles(["hello.txt"]);
  await expect(app.single.activeTab).toHaveAccessibleName("Board");
  await expect(app.single.actionBar).toHaveCount(0);

  await app.goBack();
  await app.single.expectFolder("texts");
  await app.single.tapTab("Board");
  await board.expectOpen();
  await board.expectStarted(1, 0);
  await board.expectHeaderButtons([]);
  await board.close();
  await board.expectHidden();
  await app.single.expectFolder("texts");
});
