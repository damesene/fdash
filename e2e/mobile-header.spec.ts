import { expect, test } from "./fixtures/test.ts";
import { makeWorkFolder } from "./fixtures/work-root.ts";
import { AboutDialog } from "./pages/about-dialog.ts";
import { FINGER } from "./pages/embedded-targets.ts";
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
  await app.header.expectMenuItems(["Upload", "Settings", "About fdash"]);
  await app.header.expectMenuAsSheet();
  await app.single.checks.expectTouchTargets(app.menus.items("fdash"));
  await app.header.closeMenu();
  await app.openSettings();
  await expect(app.settings.dialog).toBeVisible();
});

test("About at the end of the app menu opens as a sheet with the author, the source and the versions", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.header.choose("About fdash");
  const about = new AboutDialog(page);
  await about.expectContents();
  await about.close();
});

test("Upload in the app menu uploads into the shown tab's folder", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.upload([{ name: "from-phone.txt", content: "P" }]);
  await expect(app.notice).toHaveText('Done: Upload "from-phone.txt" to /work/dst');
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

test("tabs: no folder icon, the path's start and end where names repeat, the shown tab's close button", async ({
  page,
}) => {
  makeWorkFolder("src/deep/dst");
  const app = new FdashApp(page);
  await app.openSingle();
  const looks = app.single.tabLooks;
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.newTab();
  await app.single.goTo("/work/src/deep/dst");
  // The new tab already showed a "dst" (the folder it was opened from): wait for the typed path.
  await expect(app.single.tab("/work/src/deep/dst")).toBeVisible();

  await looks.expectShows("/work/dst", "/work/dst");
  await looks.expectShows("/work/src/deep/dst", "/work/…/dst");
  await looks.expectNoIcons(["/work/dst", "/work/src/deep/dst"]);
  await looks.expectOneIcon("Roots");
  // Only the shown tab has a close button.
  await expect(looks.closeButton("/work/src/deep/dst")).toBeVisible();
  await expect(looks.closeButton("/work/dst")).toHaveCount(0);
  await app.single.checks.expectTouchTargets(app.single.tabs);
  // The close button's target is a finger, over the tab's text, never past its tab (owner
  // decision 2026-12-21).
  await looks.expectCloseTarget("/work/src/deep/dst", FINGER);

  await looks.close("/work/src/deep/dst");
  await expect(app.single.tab("/work/src/deep/dst")).toHaveCount(0);
  await looks.expectShows("dst", "dst");

  // A locked tab shows a lock after its name and has no close button.
  await app.single.tapTab("dst");
  await app.single.longPressTab("dst");
  await app.menus.choose("Tab dst", "Lock tab");
  await looks.expectOneIcon("dst, locked");
  await expect(looks.closeButton("dst")).toHaveCount(0);
  // The other panel's only tab has one too: closing it leaves a new tab on the roots.
  await app.single.expectTabsStayWhenTapping("Roots");
  await expect(looks.closeButton("Roots")).toBeVisible();
});

test("a close button's target stops at its tab through any wrappers, and at a clipping wrapper", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  const looks = app.single.tabLooks;
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.newTab();
  await app.single.goTo("/work/src");
  await expect(app.single.tab("src")).toBeVisible();
  const direct = await looks.expectCloseTarget("src", FINGER);

  // Three plain wrappers deep, the target is the same: the tab clips it, not the button's parent.
  await looks.rewrapClose("src", 3);
  const nested = await looks.expectCloseTarget("src", FINGER);
  expect(nested.hit).toEqual(direct.hit);

  // A wrapper that clips, narrower than the target, wins: the target shrinks to it (documented in
  // the ui-kit EmbeddedButton; such wrappers do not belong between a host and its buttons).
  await looks.rewrapClose("src", 1, 30);
  const clipped = await looks.measureClose("src");
  expect(clipped.hit.right - clipped.hit.left).toBeLessThanOrEqual(31);
});
