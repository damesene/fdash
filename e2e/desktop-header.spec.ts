import { expect, test } from "./fixtures/test.ts";
import { makeWorkFolder } from "./fixtures/work-root.ts";
import { AboutDialog } from "./pages/about-dialog.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The desktop header (owner decision 2026-12-21): one row, the app menu at the logo (Upload and
 * Settings) and each panel's tabs above its panel, the left ones after the app menu, the right ones
 * from their panel's left edge (owner decision 2026-12-24). It is the window's title bar under the Window Controls Overlay (ADR-0028),
 * which Playwright cannot turn on: the tests check that its tokens fall back and where its drag
 * regions are.
 */

/** The header's height limit on a desktop: one row of tabs. */
const ONE_ROW_PX = 40;

test("the logo opens the app menu below it, with Upload and Settings, and Settings opens", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.header.openMenu();
  await app.header.expectMenuItems(["Upload", "Settings", "About fdash"]);
  await app.header.expectMenuUnderLogo();
  await app.menus.expectIcons("fdash");
  await app.header.closeMenu();
  await app.header.expectLogoFocused();
  await app.openSettings();
  await expect(app.settings.dialog).toBeVisible();
  await app.press("Escape");
  await expect(app.settings.dialog).toHaveCount(0);
  await app.expectSettingsOpenerFocused();
});

test("About at the end of the app menu names the author, the source code and the versions", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.header.choose("About fdash");
  const about = new AboutDialog(page);
  await about.expectContents();
  await about.close();
});

test("Upload in the app menu uploads into the active panel's folder", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/dst");
  await app.left.expectFolder("dst");
  await app.upload([{ name: "from-menu.txt", content: "M" }]);
  await expect(app.notice).toHaveText('Done: Upload "from-menu.txt" to /work/dst');
  await expect(app.left.row("from-menu.txt")).toBeVisible();
});

test("the header is one row with both panels' tabs, which work there", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.header.expectOneRow([app.left.tabStrip, app.right.tabStrip], ONE_ROW_PX);
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.press("Alt+t");
  await expect(app.left.tabs).toHaveCount(2);
  await app.left.goTo("/work/dst");
  await app.left.expectFolder("dst");
  await app.header.expectOneRow([app.left.tabStrip, app.right.tabStrip], ONE_ROW_PX);
  await app.left.expectTabsStayWhenClicking("src");
  await expect(app.left.activeTab).toHaveAccessibleName("src");
  await app.left.expectFolder("src");
  await app.right.openTabMenu("Roots");
  await app.menus.expectOpen("Tab Roots");
});

test("the right panel's tabs start at its left edge, the left ones after the app menu, also after moving the splitter", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.header.expectTabStarts();
  await app.splitter.dragBy(180);
  await app.splitter.expectTip("");
  await app.header.expectTabStarts();
  await app.splitter.dragBy(-360);
  await app.header.expectTabStarts();
  for (const width of [860, 940, 1400]) {
    await app.resizeTo(width);
    await app.header.expectTabStarts();
  }
});

test("without the window controls overlay the title bar tokens fall back; the empty header drags the window", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.header.expectTitleBarFallbacks();
  await app.header.expectWindowRegions();
});

test("browser tabs: no folder icon, the path's start and end where names repeat, close buttons, a lock", async ({
  page,
}) => {
  makeWorkFolder("src/deep/dst");
  const app = new FdashApp(page);
  await app.open();
  const looks = app.left.tabLooks;
  await app.left.goTo("/work/dst");
  await app.left.expectFolder("dst");
  await app.press("Alt+t");
  await app.left.goTo("/work/src/deep/dst");
  // The new tab already showed a "dst" (the folder it was opened from): wait for the typed path,
  // or the next new tab could open before it arrives and take it.
  await expect(app.left.tab("/work/src/deep/dst")).toBeVisible();
  await app.press("Alt+t");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");

  // Only the two tabs named "dst" show their path's start and end, named by the whole path.
  await looks.expectShows("/work/dst", "/work/dst");
  await looks.expectShows("/work/src/deep/dst", "/work/…/dst");
  await looks.expectShows("src", "src");
  await looks.expectNoIcons(["/work/dst", "/work/src/deep/dst", "src"]);
  await app.right.tabLooks.expectOneIcon("Roots");

  // The active tab has its close button; another one shows its own while the mouse is over it.
  await expect(looks.closeButton("src")).toBeVisible();
  // Its target stays inside its tab, clear of the other tabs (owner decision 2026-12-21).
  await looks.expectCloseTarget("src");
  await expect(looks.closeButton("/work/dst")).toBeHidden();
  await looks.hover("/work/src/deep/dst");
  await looks.close("/work/src/deep/dst");
  await expect(app.left.tabs).toHaveCount(2);
  await expect(app.left.activeTab).toHaveAccessibleName("src");
  await looks.expectShows("dst", "dst");

  // A locked tab shows a lock after its name and has no close button.
  await app.left.openTabMenu("src");
  await app.menus.choose("Tab src", "Lock tab");
  await looks.expectOneIcon("src, locked");
  await expect(looks.closeButton("src")).toHaveCount(0);
  await app.left.expectTabsStayWhenClicking("dst");
  await expect(looks.closeButton("dst")).toBeVisible();
});

test("the active panel's active tab carries the accent line; the other panel's does not", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await expect.poll(() => app.left.tabLooks.hasAccent("src")).toBe(true);
  await expect.poll(() => app.right.tabLooks.hasAccent("Roots")).toBe(false);
  await app.press("Tab");
  await expect.poll(() => app.right.tabLooks.hasAccent("Roots")).toBe(true);
  await expect.poll(() => app.left.tabLooks.hasAccent("src")).toBe(false);
});
