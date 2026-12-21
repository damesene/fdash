import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { pointOn } from "./pages/mouse.ts";

/**
 * The browser's own context menu never opens over the file lists, the tab strip, the path row and
 * fdash's open menus (brief 11.6; owner report 2026-12-21: a held right button showed both menus).
 * Linux and macOS send `contextmenu` on the press, Windows on the release: both orders are checked.
 * Text fields keep the browser's menu.
 */

const FILE_MENU = "File actions";

async function openSrc(app: FdashApp): Promise<void> {
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
}

test("a held right button opens only fdash's menu, also when the browser asks on the release", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  const elsewhere = await pointOn(app.right.crumbs);
  await app.mouse.watchNativeMenus();
  await app.mouse.holdRightAsWindows(app.left.row("b.txt"), app.menus.named(FILE_MENU));
  await app.menus.expectOpen(FILE_MENU);
  // Over the rest of the page while the menu is open (the menu keeps the pointer from it).
  await app.mouse.browserMenuEventAt(elsewhere);
  await app.mouse.expectNoNativeMenu();
});

test("a right click marks without the browser's menu in either order of events", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.mouse.watchNativeMenus();
  await app.mouse.rightClickAsWindows(await pointOn(app.left.row("a.txt")));
  await app.left.expectSelected(["a.txt"]);
  await app.mouse.rightClickAsWindows(await pointOn(app.left.tab("src")));
  await app.menus.expectOpen("Tab src");
  await app.menus.close("Tab src");
  await app.mouse.rightClickAsWindows(await pointOn(app.left.crumbs));
  await app.menus.expectOpen("Path");
  await app.mouse.expectNoNativeMenu();
});

test("Standard mouse selection opens only fdash's menu when the browser asks on the release", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.openSettings();
  await app.settings.chooseMouseSelection("Standard");
  await app.settings.save();
  await app.mouse.watchNativeMenus();
  await app.mouse.rightClickAsWindows(await pointOn(app.left.row("c.txt")));
  await app.menus.expectOpen(FILE_MENU);
  await app.mouse.expectNoNativeMenu();
});

test("a text field keeps the browser's menu", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.left.list.press("Alt+L");
  await app.mouse.watchNativeMenus();
  await app.mouse.rightClickAsWindows(await pointOn(app.left.pathField));
  await app.mouse.expectNativeMenus(2);
});
