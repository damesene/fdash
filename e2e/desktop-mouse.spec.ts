import { expect, test } from "./fixtures/test.ts";
import { DEEP_PATH, writeLongNames } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { InlineRenameEditor } from "./pages/inline-rename.ts";
import { pointOn } from "./pages/mouse.ts";

/**
 * The mouse on the desktop (owner decision 2026-12-20, brief 11.6): Total Commander selection by
 * default, the context menu at the pointer, middle clicks on rows and tabs, and the Standard mode
 * of the device setting "Mouse selection".
 */

const FILE_MENU = "File actions";

async function openSrc(app: FdashApp): Promise<void> {
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
}

test("a left click moves the cursor only; the marks stay", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.mouse.rightClick(app.left.row("a.txt"));
  await app.left.expectSelected(["a.txt"]);
  await app.left.click("c.txt");
  await app.left.expectCursor("c.txt");
  await app.left.expectSelected(["a.txt"]);
  // Ctrl toggles and Shift marks the range from the cursor, as in Explorer.
  await app.left.click("b.txt", ["Control"]);
  await app.left.expectSelected(["a.txt", "b.txt"]);
});

test("a plain left click marks nothing: the status line counts no selection", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.left.click("a.txt");
  await app.left.click("b.txt");
  await app.left.expectCursor("b.txt");
  await app.left.expectSelected([]);
  await expect(app.left.status).toHaveText("3 items");
  await app.left.expectCursorDrawn("active");
});

test("a right click toggles the mark of the row under the pointer and moves the cursor there", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.mouse.watchNativeMenus();
  await app.mouse.rightClick(app.left.row("b.txt"));
  await app.left.expectSelected(["b.txt"]);
  await app.left.expectCursor("b.txt");
  await app.mouse.rightClick(app.left.row("b.txt"));
  await app.left.expectSelected([]);
  await app.mouse.expectNoNativeMenu();
});

test("the right button dragged over rows paints marks, the first row deciding", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  const rows = ["a.txt", "b.txt", "c.txt"].map((name) => app.left.row(name));
  await app.mouse.rightDragAcross(rows);
  await app.left.expectSelected(["a.txt", "b.txt", "c.txt"]);
  await app.left.expectCursor("c.txt");
  // Starting on a marked row unmarks.
  await app.mouse.rightDragAcross([app.left.row("c.txt"), app.left.row("b.txt")]);
  await app.left.expectSelected(["a.txt"]);
});

test("the right button held opens the file menu at the pointer, never the browser's", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.mouse.watchNativeMenus();
  const point = await app.mouse.holdRight(app.left.row("b.txt"), app.menus.named(FILE_MENU));
  await app.menus.expectAt(FILE_MENU, point);
  await app.mouse.expectNoNativeMenu();
  await app.menus.expectShortcut(FILE_MENU, "Delete", "F8");
  await app.menus.expectIcons(FILE_MENU);
  await app.menus.close(FILE_MENU);
  // The hold opened the menu without marking the row and moved the cursor there.
  await app.left.expectSelected([]);
  await app.left.expectCursor("b.txt");
});

test("Ctrl+right press opens the file menu at once at the pointer, marking nothing", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.mouse.watchNativeMenus();
  await app.mouse.rightClick(app.left.row("a.txt"));
  await app.left.expectSelected(["a.txt"]);
  // A quick press, no hold: the menu opens at once, the marks stay as they were.
  const point = await app.mouse.ctrlRightClick(app.left.row("b.txt"));
  await app.menus.expectOpen(FILE_MENU);
  await app.menus.expectAt(FILE_MENU, point);
  await app.mouse.expectNoNativeMenu();
  await app.menus.close(FILE_MENU);
  await app.left.expectSelected(["a.txt"]);
  await app.left.expectCursor("b.txt");
});

test("Right button reversed: a right press opens the menu at once, Ctrl+right press marks and paints", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.openSettings();
  // The setting belongs to the Total Commander mode: Standard disables it.
  await app.settings.expectRightButtonEnabled(true);
  await app.settings.chooseMouseSelection("Standard");
  await app.settings.expectRightButtonEnabled(false);
  await app.settings.chooseMouseSelection("Total Commander");
  await app.settings.chooseRightButton("Opens the menu, Ctrl marks");
  await app.settings.save();
  await app.mouse.watchNativeMenus();
  const point = await app.mouse.rightClickAtCentre(app.left.row("b.txt"));
  await app.menus.expectOpen(FILE_MENU);
  await app.menus.expectAt(FILE_MENU, point);
  await app.mouse.expectNoNativeMenu();
  await app.menus.close(FILE_MENU);
  await app.left.expectSelected([]);
  await app.left.expectCursor("b.txt");
  await app.mouse.ctrlRightClick(app.left.row("a.txt"));
  await app.left.expectSelected(["a.txt"]);
  await app.menus.expectClosed(FILE_MENU);
  await app.mouse.rightDragAcross([app.left.row("b.txt"), app.left.row("c.txt")], { ctrl: true });
  await app.left.expectSelected(["a.txt", "b.txt", "c.txt"]);
  await app.menus.expectClosed(FILE_MENU);
  // A plain left click still only moves the cursor.
  await app.left.click("a.txt");
  await app.left.expectSelected(["a.txt", "b.txt", "c.txt"]);
});

test("Shift+F10 opens the file menu at the cursor row", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.left.click("b.txt");
  const row = await app.left.rowBox("b.txt");
  await app.left.list.press("Shift+F10");
  await app.menus.expectOpen(FILE_MENU);
  await app.menus.expectBelow(FILE_MENU, row);
  await app.menus.choose(FILE_MENU, "Rename");
  await new InlineRenameEditor(app.left).expectOpen("b.txt");
});

test("a middle click on a tab closes it; the last one gives way to a new tab on the roots", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.left.list.press("Alt+T");
  await expect(app.left.tabs).toHaveCount(2);
  await app.mouse.middleClick(app.left.activeTab);
  await expect(app.left.tabs).toHaveCount(1);
  await app.left.expectFolder("src");
  await app.mouse.middleClick(app.left.activeTab);
  await expect(app.left.tabs).toHaveCount(1);
  await app.left.expectFolder("Roots");
});

test("switching tabs moves no tab although the active title is bold", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.left.list.press("Alt+T");
  await app.left.goTo("/media/Movies");
  await app.left.expectFolder("Movies");
  await app.left.expectTabsStayWhenClicking("src");
});

test("a middle click on a folder opens it in a new tab behind the active one", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/media");
  await app.left.expectFolder("media");
  await app.mouse.middleClick(app.left.row("Movies"));
  await expect(app.left.tabs).toHaveCount(2);
  await expect(app.left.activeTab).toHaveAccessibleName("media");
  await expect(app.left.tab("Movies")).toBeVisible();
  await app.left.expectFolder("media");
});

test("the tab menu opens at the pointer and copies a tab to the other panel", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.left.openTabMenu("src");
  await app.menus.expectOpen("Tab src");
  await app.menus.choose("Tab src", "Copy tab to other panel");
  await expect(app.right.tabs).toHaveCount(2);
  await expect(app.right.activeTab).toHaveAccessibleName("src");
  await app.right.expectFolder("src");
});

test("Standard mouse selection: a right click opens the menu at once, a click selects", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.openSettings();
  await app.settings.chooseMouseSelection("Standard");
  await app.settings.save();
  await app.left.click("a.txt");
  await app.left.expectSelected(["a.txt"]);
  await app.mouse.watchNativeMenus();
  await app.mouse.rightClick(app.left.row("c.txt"));
  await app.menus.expectOpen(FILE_MENU);
  await app.mouse.expectNoNativeMenu();
  await app.menus.close(FILE_MENU);
  // The right click selected the unmarked row alone, as in Explorer.
  await app.left.expectSelected(["c.txt"]);
});

test("a right click on the path row opens the path menu at the pointer, not the browser's", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.mouse.watchNativeMenus();
  const point = await pointOn(app.left.crumbs);
  await app.mouse.rightClickAt(point);
  await app.menus.expectOpen("Path");
  await app.menus.expectAt("Path", point);
  await expect(app.menus.items("Path")).toContainText(["Copy path"]);
  await app.mouse.expectNoNativeMenu();
});

test("a long path scrolls sideways with the wheel and by dragging, and a drag opens nothing", async ({
  page,
}) => {
  writeLongNames();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo(DEEP_PATH);
  await app.left.expectFolder("fifth-level-folder");
  await app.left.expectCrumbShown("fifth-level-folder", true);
  await app.left.expectCrumbShown("Roots", false);
  await app.mouse.wheelOver(app.left.crumbs, -2000);
  await app.left.expectCrumbShown("Roots", true);
  await app.mouse.dragWithin(app.left.crumbs, 0.9, 0.1);
  await app.left.expectCrumbShown("fifth-level-folder", true);
  await app.left.expectFolder("fifth-level-folder");
});

const TRAIL = [
  "Roots",
  "work",
  "a-rather-long-folder-name-for-the-breadcrumbs",
  "second-level",
  "third-level-with-a-long-name",
  "fourth",
  "fifth-level-folder",
];

test("going up by the path row keeps the deeper folders there until another folder opens", async ({
  page,
}) => {
  writeLongNames();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo(DEEP_PATH);
  await app.left.expectFolder("fifth-level-folder");
  await app.left.clickCrumb("second-level");
  await app.left.expectFolder("second-level");
  await app.left.expectTrail(TRAIL, "second-level");
  // A deeper crumb of the trail opens that folder; the trail stays.
  await app.left.clickCrumb("fourth");
  await app.left.expectFolder("fourth");
  await app.left.expectTrail(TRAIL, "fourth");
  await app.left.clickCrumb("work");
  await app.left.expectTrail(TRAIL, "work");
  // A folder off the trail starts a new one.
  await app.left.goTo("/work/src");
  await app.left.expectTrail(["Roots", "work", "src"], "src");
  // The root's `/` joins the first folder like the separators after it.
  await app.left.expectRootCrumbJoins("work");
});

test("the rows of the desktop list show the icons of folders and files", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/media");
  await app.left.expectFolder("media");
  await app.left.expectRowIcons(["Movies", "readme.txt", "Documents"]);
});

test("a tab keeps its height between the roots overview's icon and a folder's name", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.expectFolder("Roots");
  const withIcon = await app.left.activeTabHeight();
  await app.left.goTo("/media");
  await app.left.expectFolder("media");
  expect(await app.left.activeTabHeight()).toBeCloseTo(withIcon, 0);
});
