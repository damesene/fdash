import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The desktop header (owner decision 2026-12-21): one row, the app menu at the logo (Upload and
 * Settings) and each panel's tabs above its panel, both starting at the same offset from their
 * panel's left edge. It is the window's title bar under the Window Controls Overlay (ADR-0028),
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
  await app.header.expectMenuItems(["Upload", "Settings"]);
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

test("Upload in the app menu uploads into the active panel's folder", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/dst");
  await app.left.expectFolder("dst");
  await app.upload([{ name: "from-menu.txt", content: "M" }]);
  await expect(app.notice).toHaveText("Uploaded 1 file.");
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

test("both panels' tabs start at the same offset from their panel's edge, also after moving the splitter", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.header.expectEqualTabOffsets();
  await app.splitter.dragBy(180);
  await app.splitter.expectTip("");
  await app.header.expectEqualTabOffsets();
  await app.splitter.dragBy(-360);
  await app.header.expectEqualTabOffsets();
  for (const width of [860, 940, 1400]) {
    await app.resizeTo(width);
    await app.header.expectEqualTabOffsets();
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
