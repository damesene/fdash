import { expect, test } from "@playwright/test";
import { desktopExecutable, launchDesktopApp, prepareDesktopTree } from "../fixtures/desktop-app.ts";
import { DetachedWindow } from "../pages/detached-window.ts";
import { FdashApp } from "../pages/fdash-app.ts";

const FILE = "readme.txt";
const VIEWER = "Text viewer";

/**
 * A viewer in a window of its own in the desktop app (ADR-0038): both windows talk over a
 * `BroadcastChannel` of the `fdash:` scheme, and the windows go with the main one.
 */
test("a viewer moves to a new window and back, and its window goes with the main one", async () => {
  const { dataDir } = prepareDesktopTree();
  const { app: electron, page } = await launchDesktopApp(
    dataDir,
    desktopExecutable(test.info().config.metadata),
  );
  try {
    const app = new FdashApp(page);
    await expect(app.left.row("big")).toBeVisible({ timeout: 30_000 });
    await app.left.goTo("/work/docs");
    await app.left.expectFolder("docs");
    await app.left.click(FILE);
    await app.press("F3");
    await app.viewers.expectOpen(FILE, VIEWER);

    const first = await DetachedWindow.open(app, page, FILE);
    await first.viewers.expectOpen(FILE, VIEWER);
    await expect(first.viewers.textOf(FILE)).toHaveText("hello from the desktop app\n");
    await first.viewers.expectClearOfWindowButtons(FILE);
    await app.viewers.expectClosed(FILE);
    await first.attachBack(FILE);
    await first.expectClosed();
    await app.viewers.expectOpen(FILE, VIEWER);

    const second = await DetachedWindow.open(app, page, FILE);
    await second.viewers.expectOpen(FILE, VIEWER);
    const gone = electron.waitForEvent("close");
    await page.close();
    await second.expectClosed();
    await gone;
  } finally {
    await electron.close().catch(() => undefined);
  }

  const again = await launchDesktopApp(dataDir, desktopExecutable(test.info().config.metadata));
  try {
    const app = new FdashApp(again.page);
    await app.tabMoves.expectNames(app.left.tabs, ["docs", FILE]);
  } finally {
    await again.app.close();
  }
});
