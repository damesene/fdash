import {
  HOLD_INDICATOR_DELAY_MS,
  RIGHT_HOLD_MENU_MS,
} from "../packages/web-core/src/gestures/gesture-constants.ts";
import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The ring beside the pointer while the right button is held on a row (owner request 2026-12-21):
 * it shows after a short delay, fills over the hold, and when full the file menu opens at the
 * pointer and the ring goes. A quick right click and a right drag show none. The page's clock is
 * stopped, so each moment is looked at on purpose.
 */

const FILE_MENU = "File actions";

async function openSrc(app: FdashApp): Promise<void> {
  // The ring fills by a transition: motion is on for these tests.
  await app.allowMotion();
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  // The rows too: the listing needs the clock to run.
  await expect(app.left.row("a.txt")).toBeVisible();
  await app.stopTime();
}

test("holding the right button fills a ring beside the pointer, then opens the menu there", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.mouse.watchNativeMenus();
  const point = await app.mouse.pressRight(app.left.row("b.txt"));
  await app.passTime(HOLD_INDICATOR_DELAY_MS - 50);
  await expect(app.mouse.holdIndicator).toBeHidden();
  await app.passTime(100);
  await app.mouse.expectHoldIndicatorBeside(point);
  await app.menus.expectClosed(FILE_MENU);
  await app.passTime(RIGHT_HOLD_MENU_MS - HOLD_INDICATOR_DELAY_MS);
  await app.menus.expectOpen(FILE_MENU);
  await app.menus.expectAt(FILE_MENU, point);
  await expect(app.mouse.holdIndicator).toBeHidden();
  // Windows sends the browser's menu event on the release.
  await app.mouse.releaseRight();
  await app.mouse.browserMenuEventAt(point);
  await app.mouse.expectNoNativeMenu();
  await app.menus.expectOpen(FILE_MENU);
  await app.left.expectSelected([]);
});

test("a quick right click shows no ring and toggles the mark", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.mouse.pressRight(app.left.row("a.txt"));
  await app.passTime(HOLD_INDICATOR_DELAY_MS - 50);
  await app.mouse.releaseRight();
  await app.passTime(RIGHT_HOLD_MENU_MS);
  await expect(app.mouse.holdIndicator).toBeHidden();
  await app.left.expectSelected(["a.txt"]);
  await app.menus.expectClosed(FILE_MENU);
});

test("releasing early hides the ring at once and opens nothing", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.mouse.pressRight(app.left.row("a.txt"));
  await app.passTime(HOLD_INDICATOR_DELAY_MS + 50);
  await expect(app.mouse.holdIndicator).toBeVisible();
  await app.mouse.releaseRight();
  await expect(app.mouse.holdIndicator).toBeHidden();
  await app.passTime(RIGHT_HOLD_MENU_MS);
  await app.menus.expectClosed(FILE_MENU);
  await app.left.expectSelected(["a.txt"]);
});

test("a right drag paints marks and the ring does not linger", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.mouse.pressRight(app.left.row("a.txt"));
  await app.passTime(HOLD_INDICATOR_DELAY_MS + 50);
  await expect(app.mouse.holdIndicator).toBeVisible();
  await app.mouse.moveTo(app.left.row("b.txt"));
  await app.mouse.moveTo(app.left.row("c.txt"));
  await expect(app.mouse.holdIndicator).toBeHidden();
  await app.passTime(RIGHT_HOLD_MENU_MS);
  await app.mouse.releaseRight();
  await expect(app.mouse.holdIndicator).toBeHidden();
  await app.menus.expectClosed(FILE_MENU);
  await app.left.expectSelected(["a.txt", "b.txt", "c.txt"]);
});
