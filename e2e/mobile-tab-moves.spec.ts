import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Moving tabs on a phone (owner decision 2026-12-22): a long-press on a tab opens its menu, as
 * before; moving the finger on drags the tab along the one strip, across the separator into the
 * other panel too. The tab menu moves it left, right or to the other panel without dragging. A
 * strip with more tabs than fit keeps the shown tab in view and lists all in "All tabs".
 */

/** The first panel with Movies and Music (shown), the second with its roots tab. */
async function twoTabs(app: FdashApp): Promise<void> {
  await app.openSingle();
  await app.single.goTo("/media/Movies");
  await app.single.expectFolder("Movies");
  await app.single.newTab();
  await app.single.goTo("/media/Music");
  await app.single.expectFolder("Music");
  await app.single.expectTabNames(["Movies", "Music", "Roots"]);
}

test("a long-press and a move drags a tab along the strip and reorders it", async ({ page }) => {
  const app = new FdashApp(page);
  await twoTabs(app);
  await app.tabMoves.touchDrag(app.single.touch, app.single.tab("Music"), app.single.tab("Movies"), "start");
  await app.single.expectTabNames(["Music", "Movies", "Roots"]);
  await expect(app.single.activeTab).toHaveAccessibleName("Music");
  await app.single.expectFolder("Music");
  await app.menus.expectClosed("Tab Music");
});

test("a tab dragged past the separator moves to the other panel; the pager follows", async ({ page }) => {
  const app = new FdashApp(page);
  await twoTabs(app);
  await app.tabMoves.touchDrag(app.single.touch, app.single.tab("Movies"), app.single.tab("Roots"), "end");
  await app.single.expectTabNames(["Music", "Roots", "Movies"]);
  await expect(app.single.activeTab).toHaveAccessibleName("Movies");
  await app.single.expectFolder("Movies");
});

test("a tab dropped with a finger past the last tab goes to the strip's end", async ({ page }) => {
  const app = new FdashApp(page);
  await twoTabs(app);
  const moves = app.tabMoves;
  const past = await moves.pastStrip(app.single.strip, await moves.windowWidth());
  await moves.touchDrag(app.single.touch, app.single.tab("Movies"), past);
  await app.single.expectTabNames(["Music", "Roots", "Movies"]);
  await expect(app.single.activeTab).toHaveAccessibleName("Movies");
  await app.single.expectFolder("Movies");
});

test("a long-press on the shown tab's close button opens its menu or drags the tab; it does not close it", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await twoTabs(app);
  await app.single.touch.longPress(app.single.closeTabButton("Music"));
  await app.menus.expectOpen("Tab Music");
  await app.menus.close("Tab Music");
  await app.single.expectTabNames(["Movies", "Music", "Roots"]);
  await app.tabMoves.touchDrag(
    app.single.touch,
    app.single.closeTabButton("Music"),
    app.single.tab("Movies"),
    "start",
  );
  await app.single.expectTabNames(["Music", "Movies", "Roots"]);
  await expect(app.single.activeTab).toHaveAccessibleName("Music");
  await app.single.closeTabButton("Music").tap();
  await app.single.expectTabNames(["Movies", "Roots"]);
});

test("a long-press without moving still opens the tab menu, which moves the tab", async ({ page }) => {
  const app = new FdashApp(page);
  await twoTabs(app);
  await app.single.longPressTab("Movies");
  await app.menus.choose("Tab Movies", "Move tab right");
  await app.single.expectTabNames(["Music", "Movies", "Roots"]);
  await app.single.longPressTab("Movies");
  await app.menus.choose("Tab Movies", "Move tab to other panel");
  await app.single.expectTabNames(["Music", "Roots", "Movies"]);
  await expect(app.single.activeTab).toHaveAccessibleName("Movies");
  await app.single.expectFolder("Movies");
  await app.single.longPressTab("Movies");
  await app.menus.choose("Tab Movies", "Move tab left");
  await app.single.expectTabNames(["Music", "Movies", "Roots"]);
});

test("more tabs than fit: the shown tab stays in view and All tabs shows a hidden one", async ({ page }) => {
  const names = Array.from({ length: 8 }, (_, index) => `t${index + 1}`);
  for (const name of names) mkdirSync(join(WORK_ROOT, name));
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/t1");
  await app.single.expectFolder("t1");
  for (const name of names.slice(1)) {
    await app.single.newTab();
    await app.single.goTo(`/work/${name}`);
    await app.single.expectFolder(name);
  }
  const moves = app.tabMoves;
  await moves.expectInView(app.single.tab("t8"), app.single.strip);
  await moves.expectHiddenEnd(app.single.strip, "start");
  await app.single.touch.tap(moves.allTabsButton());
  await moves.chooseInAllTabs("t1", "All tabs", (item) => app.single.touch.tap(item));
  await expect(app.single.activeTab).toHaveAccessibleName("t1");
  await app.single.expectFolder("t1");
  await moves.expectInView(app.single.tab("t1"), app.single.strip);
  // The last tab, dragged to the strip's start, scrolls it back there and lands first.
  await app.single.tapTab("t8");
  await moves.expectInView(app.single.tab("t8"), app.single.strip);
  await moves.touchDragToStripEnd(app.single.touch, app.single.tab("t8"), app.single.strip, "start", 2500);
  await app.single.expectTabNames(["t8", ...names.slice(0, 7), "Roots"]);
});

test("a tab opened after the last one shows with the New tab button after it", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  // The strip's last tab is the second panel's; new tabs open after it.
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.tapTab("Roots");
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  const moves = app.tabMoves;
  for (let count = 3; count <= 8; count += 1) {
    await app.single.newTab();
    await expect(app.single.tabs).toHaveCount(count);
    await moves.expectInView(app.single.newTabTarget, app.single.strip);
  }
  await expect(moves.allTabsButton()).toBeVisible();
  await moves.expectHiddenEnd(app.single.strip, "start");
});
