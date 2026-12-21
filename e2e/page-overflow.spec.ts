import { expect, test } from "./fixtures/test.ts";
import { DEEP_PATH, LONG_FILE_NAME, writeLongNames } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { Pwa } from "./pages/pwa.ts";

/**
 * The app never scrolls or overflows as a whole (owner requirement for M4, docs/testing.md), on
 * the desktop and the phone profile, in both layouts and at several widths: only inner areas
 * (lists, tab strips, dialogs, the jobs panel) scroll, and long names never widen the page.
 */

const WIDTHS = [320, 412, 860, 940, 1400] as const;
const DEEP_FOLDER = "fifth-level-folder";

test.beforeEach(() => {
  writeLongNames();
});

/** Runs `check` at every width, in the layout each width gets. */
async function atEveryWidth(app: FdashApp, check: (width: number) => Promise<void>): Promise<void> {
  for (const width of WIDTHS) {
    await app.resizeTo(width);
    await check(width);
  }
}

test("the roots overview and a folder with long names and a deep path", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await atEveryWidth(app, () => app.expectNoPageOverflow());
  await app.showFolder(DEEP_PATH, DEEP_FOLDER);
  await app.expectEntry(LONG_FILE_NAME);
  await atEveryWidth(app, () => app.expectNoPageOverflow());
});

test("many tabs scroll inside their strip and never widen the page", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.showFolder(DEEP_PATH, DEEP_FOLDER);
  // Tabs are at least `--fd-tab-min-width` wide: six of them are wider than the narrowest window.
  for (let opened = 0; opened < 5; opened += 1) await app.press("Alt+t");
  await atEveryWidth(app, () => app.expectNoPageOverflow());
});

test("the reload notice, the jobs and a clipboard draft", async ({ page }) => {
  const app = new FdashApp(page);
  await app.traffic.reportNewerServerBuild();
  await app.open();
  await expect(app.reloadButton).toBeVisible();
  await app.showFolder(DEEP_PATH, DEEP_FOLDER);
  // Selecting the long name (selection mode with the action bar in the single layout), then
  // copying it shows a draft with the jobs. The jobs (the corner panel, the phone's sheet) are open
  // while the window changes its width.
  await app.press("End", "Insert");
  await app.jobs.open();
  await atEveryWidth(app, () => app.expectNoPageOverflow());
  await app.jobs.close();
  await app.press("Control+c");
  await app.clipboard.expectDrafts([`Copy · ${LONG_FILE_NAME}`]);
  await atEveryWidth(app, () => app.expectNoPageOverflow());
  // The jobs list with the long draft (its Start and X beside the name) never scrolls sideways.
  await app.jobs.open();
  await atEveryWidth(app, async () => {
    await app.expectNoPageOverflow();
    await app.jobs.expectNoSidewaysScroll();
  });
});

test("every dialog fits the window", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.showFolder(DEEP_PATH, DEEP_FOLDER);

  // The actions of each dialog stay in view at every width (owner 2026-12-21).
  const dialogs: { name: string; actions: string[]; open: () => Promise<void> }[] = [
    { name: "Settings", actions: ["Cancel", "Save"], open: () => app.openSettings() },
    { name: "New folder", actions: ["Cancel", "Create"], open: () => app.press("F7") },
    { name: "Rename", actions: ["Cancel", "Rename"], open: () => app.press("F2") },
    { name: "Delete", actions: ["Cancel", "Delete"], open: () => app.press("F8") },
    { name: "Copy to folder", actions: ["Cancel"], open: () => app.press("F5") },
    { name: "Bookmarks", actions: [], open: async () => void (await app.openBookmarks()) },
  ];
  for (const dialog of dialogs) {
    // The last width was the widest: the dual layout.
    await (await app.activeList()).focus();
    // Rename and Delete need an entry under the cursor (the parent row has no actions).
    await app.cursorToFirstEntry();
    await dialog.open();
    const shown = app.dialog(dialog.name);
    await expect(shown).toBeVisible();
    await atEveryWidth(app, async () => {
      await app.expectNoPageOverflow();
      await app.dialogFrame.expectActionsPinned(shown, dialog.actions, false);
    });
    await app.press("Escape");
    await expect(shown).toBeHidden();
  }
});

test("the folder picker asking where files shared by another app go", async ({ page }) => {
  const app = new FdashApp(page);
  const pwa = new Pwa(page);
  await app.open();
  await pwa.expectWorkerControlsPage();
  await pwa.shareFiles([{ name: LONG_FILE_NAME, content: "shared" }]);
  const title = pwa.sharePickerTitle(1);
  await app.picker.expectOpen(title);
  await atEveryWidth(app, () => app.expectNoPageOverflow());
  await app.picker.open(title, "Roots", "work");
  await app.picker.expectFolder(title, "/work");
  await atEveryWidth(app, () => app.expectNoPageOverflow());
  await app.picker.cancel(title);
  await app.picker.expectClosed(title);
});

test("the overflow check itself catches a shell that overflows or scrolls", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.expectNoPageOverflow();
  await app.fit.breakForSelfTest("tall");
  await expect(app.expectNoPageOverflow()).rejects.toThrow(/content height/);
  await app.reload();
  await app.expectNoPageOverflow();
  await app.fit.breakForSelfTest("wide");
  await expect(app.expectNoPageOverflow()).rejects.toThrow(/content (width|height)|scroll/);
});

test("menus and the tab set, copy or move and conflict dialogs fit the window", async ({ page }) => {
  const app = new FdashApp(page);
  const start = app.viewportWidth();
  await app.open();
  await app.any.showTwoFolders(["/work/src", "src"], ["/work/dst", "dst"]);
  /** Checks every width, then goes back to the layout the test started in. */
  const sweep = async () => {
    await atEveryWidth(app, () => app.expectNoPageOverflow());
    await app.resizeTo(start);
  };

  for (const menu of await app.any.menus("src")) {
    await menu.open();
    await app.menus.expectOpen(menu.title);
    await sweep();
    await app.press("Escape");
    await app.menus.expectClosed(menu.title);
  }

  await app.any.openTabMenu("src");
  await app.menus.choose("Tab src", "Save tab set");
  await expect(app.tabSetDialog.dialog).toBeVisible();
  await sweep();
  await app.press("Escape");
  await expect(app.tabSetDialog.dialog).toBeHidden();

  // c.txt exists in dst: copying it there asks about the conflict (a finger's drop opens the drop menu first).
  await app.any.copyByDragToTab("c.txt", "dst", sweep);
  await expect(app.conflict.dialog).toBeVisible();
  await sweep();
  await atEveryWidth(app, async () => {
    await app.conflict.expectReadable();
    await app.dialogFrame.expectActionsPinned(app.conflict.dialog, ["Skip", "Keep both", "Overwrite"], false);
  });
  await app.resizeTo(start);
  await app.conflict.answer("Skip");
  await expect(app.conflict.dialog).toBeHidden();
});
