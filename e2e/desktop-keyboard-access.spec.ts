import { join } from "node:path";
import { setWritable } from "./fixtures/folder-access.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { KeyboardAccess } from "./pages/keyboard-access.ts";

/**
 * Keyboard access on a desktop (docs/progress/m6-accessibility.md, WCAG 2.2 AA): the jobs list is
 * reachable and usable by keys alone, focus is visible also in forced colours, the tab and path
 * menus open with the menu key, the action bar lists reorder without dragging and the page's title
 * names the folder.
 */

async function openWork(app: FdashApp): Promise<void> {
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
}

/** A copy onto an existing name waits for its answer; Escape leaves it waiting in the list. */
async function waitingCopy(app: FdashApp, name: string): Promise<void> {
  await app.left.click(name);
  await app.press("F5");
  await app.fileDialog.confirm("Copy");
  await expect(app.conflict.dialog).toBeVisible();
  await app.press("Escape");
}

test("Alt+J takes the focus to the jobs, arrows walk them and Tab and Enter cancel one (item 1)", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const keys = new KeyboardAccess(page);
  await openWork(app);
  const failed = 'Copy "a.txt" to /work/dst';
  const waiting = 'Copy "c.txt" to /work/dst';
  setWritable(join(WORK_ROOT, "dst"), false);
  try {
    await app.left.click("a.txt");
    await app.press("F5");
    await app.fileDialog.confirm("Copy");
    await expect(app.jobs.card(failed)).toContainText("Failed");
  } finally {
    setWritable(join(WORK_ROOT, "dst"), true);
  }
  await waitingCopy(app, "c.txt");
  await app.left.list.focus();

  await app.press("Alt+j");
  await expect(app.jobs.region).toBeVisible();
  await expect(app.jobs.job(waiting)).toBeFocused();
  await app.press("ArrowDown");
  await expect(app.jobs.job(failed)).toBeFocused();
  await app.press("ArrowUp");
  await expect(app.jobs.job(waiting)).toBeFocused();
  await keys.tabTo(app.jobs.action(waiting, "Cancel"));
  await app.press("Enter");
  await app.jobs.expectStatus(waiting, "Cancelled");

  // Alt+J gives the focus back to the list it came from.
  await app.jobs.job(waiting).focus();
  await app.press("Alt+j");
  await expect(app.jobs.region).toBeHidden();
  await app.left.expectFocused();
});

test("the focus shows as an outline in forced colours (item 2)", async ({ page }) => {
  const app = new FdashApp(page);
  const keys = new KeyboardAccess(page);
  await openWork(app);
  await waitingCopy(app, "c.txt");
  await page.emulateMedia({ forcedColors: "active" });
  const waiting = 'Copy "c.txt" to /work/dst';
  await app.left.list.focus();
  await app.press("Alt+j");
  await keys.expectFocusOutline(app.jobs.job(waiting));
  await keys.tabTo(app.jobs.action(waiting, "Cancel"));
  await keys.expectFocusOutline(app.jobs.action(waiting, "Cancel"));
});

test("Shift+F10 opens the menu of the focused tab and of the path bar (item 8)", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.tab("src").focus();
  await app.press("Shift+F10");
  await app.menus.expectOpen("Tab src");
  await app.press("Escape");
  await app.menus.expectClosed("Tab src");
  await app.left.focusCrumb("src");
  await app.press("Shift+F10");
  await app.menus.expectOpen("Path");
});

test("Alt+F10 goes to the panel's buttons: arrows walk them, Enter presses, Escape goes back", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const keys = new KeyboardAccess(page);
  await openWork(app);
  await app.left.list.focus();
  await app.press("Alt+F10");
  await app.left.expectTabFocused("src");
  // Past the strip's own buttons the path row follows.
  await keys.tabTo(app.left.crumb("Roots"), 12, "ArrowRight");
  await app.press("Escape");
  await app.left.expectFocused();
  await app.press("Alt+F10");
  await keys.tabTo(app.left.crumb("Roots"), 12, "ArrowRight");
  await app.press("Enter");
  await app.left.expectFolder("Roots");
  await app.left.list.focus();
  await app.press("Alt+F10");
  await app.left.expectTabFocused("Roots");
  await app.press("Shift+Tab");
  await app.right.expectFocused();
});

test("a click on an action bar item's handle moves it with a menu (item 10)", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.openSettings();
  await app.settings.openActionBar();
  const before = await app.actionBarSettings.items("While browsing");
  const first = before[0] ?? "";
  await app.actionBarSettings.openMoveMenu("While browsing", first);
  await app.menus.expectDisabled(`Move ${first}`, "Move up");
  await app.menus.expectDisabled(`Move ${first}`, "Move to top");
  await app.menus.choose(`Move ${first}`, "Move to bottom");
  await expect.poll(() => app.actionBarSettings.items("While browsing")).toEqual([...before.slice(1), first]);
});

test("the page's title names the folder shown (L4)", async ({ page }) => {
  const app = new FdashApp(page);
  const keys = new KeyboardAccess(page);
  await openWork(app);
  await keys.expectTitle("src - fdash");
  await app.press("Tab");
  await keys.expectTitle("dst - fdash");
});
