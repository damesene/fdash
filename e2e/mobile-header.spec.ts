import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The phone header (owner decision 2026-12-21): one row with the app menu at the logo (the icon and
 * a chevron; Upload and Settings in a bottom sheet) and the tab strip, which works and scrolls
 * sideways there.
 */

test("the logo opens the app menu as a sheet, and Settings opens from it", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.header.openMenu();
  await app.header.expectMenuItems(["Upload", "Settings"]);
  await app.header.expectMenuAsSheet();
  await app.single.checks.expectTouchTargets(app.menus.items("fdash"));
  await app.header.closeMenu();
  await app.openSettings();
  await expect(app.settings.dialog).toBeVisible();
});

test("Upload in the app menu uploads into the shown tab's folder", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.upload([{ name: "from-phone.txt", content: "P" }]);
  await expect(app.notice).toHaveText("Uploaded 1 file.");
  await expect(app.single.row("from-phone.txt")).toBeVisible();
});

test("the header is one row holding the tabs, which work there", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.newTab();
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.checks.expectOneRowHeader();
  await app.header.expectOneRow([app.single.strip], 48);
  await app.single.checks.expectTouchTargets(app.single.headerTargets);
  await app.single.tapTab("src");
  await expect(app.single.activeTab).toHaveAccessibleName("src");
  await app.single.expectFolder("src");
  await app.single.expectNoHorizontalScroll();
});
