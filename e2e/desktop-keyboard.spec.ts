import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SMOKE_ROOT } from "./fixtures/run-folders.ts";
import { COLON_NAME, RAW_NAME_SHOWN } from "./fixtures/special-names.ts";
import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { pressWithoutCode } from "./pages/press-without-code.ts";

/**
 * The M2 acceptance suite (brief 16): browsing the desktop layout with the keyboard only, in
 * Chromium. The fixture tree comes from `e2e/fixtures/make-e2e-root.mjs`.
 */

async function openMedia(app: FdashApp): Promise<void> {
  await app.open();
  await app.left.expectFocused();
  await app.left.expectCursor("archive");
  await app.left.cursorTo("media");
  await app.press("Enter");
  await app.left.expectFolder("media");
  // The listing has arrived once the cursor sits on its first row.
  await app.left.expectCursor("Documents");
}

test("opens folders with Enter and returns with Backspace, cursor on the folder left", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.left.expectCursor("Documents");
  await app.press("ArrowDown");
  await app.left.expectCursor("Movies");
  await app.press("Enter");
  await app.left.expectFolder("Movies");
  await app.left.expectCursor("Alien (1979).mkv");
  await app.press("End");
  await app.left.expectCursor("Casablanca (1942).mkv");
  await app.press("Backspace");
  await app.left.expectFolder("media");
  await app.left.expectCursor("Movies");
  await app.press("Backspace");
  await app.left.expectCursor("media");
  // Back and forward walk the tab's history (Backspace navigations are part of it).
  await app.press("Alt+ArrowLeft");
  await app.left.expectFolder("media");
  await app.press("Alt+ArrowRight");
  await app.left.expectFolder("Roots");
});

test("opens folders with the Enter of a macro key (no code) and of the numpad", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.cursorTo("media");
  await pressWithoutCode(page, "Enter");
  await app.left.expectFolder("media");
  await app.left.cursorTo("Movies");
  await app.press("NumpadEnter");
  await app.left.expectFolder("Movies");
});

test("sorts folders first and names naturally, shows escaped and special names", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  expect(await app.left.rowNames()).toEqual([
    "Documents",
    "Movies",
    "Music",
    "b2.txt",
    "b10.txt",
    RAW_NAME_SHOWN,
    COLON_NAME,
    "link to readme",
    "readme.txt",
  ]);
});

test("switches panels with Tab and swaps them with Ctrl+U", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.press("Tab");
  await app.right.expectFocused();
  await app.right.expectCursor("archive");
  await app.press("Tab");
  await app.left.expectFocused();
  await app.press("Control+u");
  await app.right.expectFolder("media");
  await app.left.expectFolder("Roots");
});

test("selects with Insert, Space, Shift+arrows and Ctrl+A", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.press("End", "Insert");
  await app.cursorToFirstEntry();
  await app.press("Space");
  await expect(app.left.selectedRows).toHaveCount(2);
  await app.left.expectCursor("Movies");
  await expect(app.left.status).toContainText("2 of 9 selected");
  // Nothing marked: everything, then inverted.
  await app.press("Control+a", "*");
  await expect(app.left.selectedRows).toHaveCount(0);
  await app.press("Shift+ArrowDown", "Shift+ArrowDown");
  await expect(app.left.selectedRows).toHaveCount(3);
  await app.press("Control+a");
  await expect(app.left.selectedRows).toHaveCount(9);
});

test("Escape in the list keeps the marked items, / unmarks them and opens no filter", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.press("Insert", "Insert");
  await app.left.expectSelected(["Documents", "Movies"]);
  await app.press("Escape");
  // The next key is handled after Escape, so the marks below are those it left.
  await app.press("Insert");
  await app.left.expectSelected(["Documents", "Movies", "Music"]);
  for (const key of ["/", "NumpadDivide"]) {
    await app.press(key);
    await app.left.expectSelected([]);
    // With nothing marked it does nothing; the keys after it still reach the list, not a filter.
    await app.press(key, "Home", "ArrowDown", "Insert", "Insert");
    await app.left.expectSelected(["Documents", "Movies"]);
    await expect(app.left.rows).toHaveCount(9);
  }
});

test("inverts the selection with *, the typed character on any layout", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.press("Insert", "Insert");
  await app.left.expectSelected(["Documents", "Movies"]);
  await app.press("*");
  await expect(app.left.selectedRows).toHaveCount(7);
  await expect(app.left.row("Documents")).toHaveAttribute("aria-selected", "false");
  await app.press("*");
  await app.left.expectSelected(["Documents", "Movies"]);
});

test("shows hidden files with Alt+H", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await expect(app.left.row(".hidden")).toHaveCount(0);
  await app.press("Alt+h");
  await expect(app.left.row(".hidden")).toBeVisible();
  await expect(app.left.rows).toHaveCount(10);
});

test("shows a file created meanwhile after Alt+R, and says the folder reloaded", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.left.cursorTo("Music");
  await app.press("Enter");
  await app.left.expectFolder("Music");
  await app.left.expectEmptyFolder();
  const created = join(SMOKE_ROOT, "Music", "new song.flac");
  writeFileSync(created, "");
  try {
    await app.press("Alt+r");
    await expect(app.left.row("new song.flac")).toBeVisible();
    await app.messages.expectInfo("Reloaded /media/Music");
  } finally {
    rmSync(created, { force: true });
  }
});

test("manages tabs with Alt+T, Alt+W, Alt+comma, Alt+period and Alt+number", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.press("Alt+t", "Alt+t");
  await expect(app.left.tabs).toHaveCount(3);
  await app.press("Enter");
  await expect(app.left.activeTab).toHaveAccessibleName("Documents");
  await app.press("Alt+1");
  await expect(app.left.activeTab).toHaveAccessibleName("media");
  await app.press("Alt+Comma");
  await expect(app.left.activeTab).toHaveAccessibleName("Documents");
  await app.press("Alt+Period");
  await expect(app.left.activeTab).toHaveAccessibleName("media");
  await app.press("Alt+w");
  await expect(app.left.tabs).toHaveCount(2);
});

test("switches tabs with the keyboard alone: one tab stop per strip, arrows move, Enter and Space activate", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.press("Alt+t", "Enter");
  await expect(app.left.activeTab).toHaveAccessibleName("Documents");
  await app.press("Alt+1");
  await expect(app.left.activeTab).toHaveAccessibleName("media");
  // Tab enters the left strip on its active tab.
  await app.header.focusLogo();
  await app.press("Tab");
  await app.left.expectTabFocused("media");
  // Arrows move focus without activating; Enter activates the focused tab, focus stays on it.
  await app.press("ArrowRight");
  await app.left.expectTabFocused("Documents");
  await expect(app.left.activeTab).toHaveAccessibleName("media");
  await app.press("Enter");
  await expect(app.left.activeTab).toHaveAccessibleName("Documents");
  await app.left.expectFolder("Documents");
  await app.left.expectTabFocused("Documents");
  await app.press("Home");
  await app.left.expectTabFocused("media");
  await app.press("Space");
  await expect(app.left.activeTab).toHaveAccessibleName("media");
  await app.press("End");
  await app.left.expectTabFocused("Documents");
  await app.press("ArrowRight");
  await app.left.expectTabFocused("media");
  // Tab leaves the strip for the next one (the right panel's, in the header) and Shift+Tab returns.
  await app.press("Tab");
  await app.right.expectTabFocused("Roots");
  await app.press("Shift+Tab");
  await app.left.expectTabFocused("media");
  // The app's own tab keys still work there, and the tab stop follows the active tab.
  await app.press("Alt+Period");
  await expect(app.left.activeTab).toHaveAccessibleName("Documents");
  await app.press("Shift+Tab");
  await app.header.expectLogoFocused();
  await app.press("Tab");
  await app.left.expectTabFocused("Documents");
});

test("keeps the browser's own function keys away (F3, F5, F7 do not reload or search)", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.press("Alt+t");
  await expect(app.left.tabs).toHaveCount(2);
  // F7 opens the new folder dialog; F8 and F5 pressed in it still never reach the browser.
  for (const key of ["F3", "F7", "F8", "F5"]) expect(await app.pressIsKeptFromBrowser(key), key).toBe(true);
  await app.fileDialog.expectOpen("New folder");
  await app.fileDialog.cancel("New folder");
  // A reload would have reset the workspace to one tab per panel.
  await expect(app.left.tabs).toHaveCount(2);
  // The other panel shows no folder, so F5 asks for the target in the folder picker (M4); keys
  // pressed there stay away from the browser too.
  for (const key of ["F5", "F3", "F7", "F5"]) expect(await app.pressIsKeptFromBrowser(key), key).toBe(true);
  await app.picker.expectOpen("Copy to folder");
  await app.picker.cancel("Copy to folder");
  await expect(app.left.tabs).toHaveCount(2);
});

test("Enter opens the file under the cursor in its viewer; Open with downloads a file no viewer opens", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openMedia(app);
  const downloads = app.countDownloads();
  await app.left.cursorTo("readme.txt");
  await app.press("Enter");
  await app.viewers.expectOpen("readme.txt", "Text viewer");
  await expect(app.viewers.textOf("readme.txt")).toHaveText("fdash end-to-end fixture\n");
  await app.viewers.pressInPage("readme.txt", "Text viewer", "Escape");
  await app.viewers.expectClosed("readme.txt");
  await app.left.cursorTo("Movies");
  await app.press("Enter");
  await app.left.expectFolder("Movies");
  await app.left.cursorTo("Alien (1979).mkv");
  await app.press("Enter");
  await app.viewers.expectChoices("Alien (1979).mkv", ["Download"]);
  expect(downloads()).toBe(0);
  const file = await app.download(() => app.viewers.download("Alien (1979).mkv"));
  expect(file.suggestedFilename()).toBe("Alien (1979).mkv");
  expect(readFileSync(await file.path(), "utf8")).toBe("0123456789");
});

test("works with the mouse too: click, Ctrl+click, Shift+click, double-click, sort by column", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.left.click("b2.txt");
  await app.left.click("readme.txt", ["Shift"]);
  await expect(app.left.selectedRows).toHaveCount(6);
  await app.left.click("b10.txt", ["Control"]);
  await expect(app.left.selectedRows).toHaveCount(5);
  await app.left.sortBy("Size");
  await app.left.openWithDoubleClick("Movies");
  await app.left.expectFolder("Movies");
  await app.left.sortBy("Size");
  await expect.poll(async () => (await app.left.rowNames())[0]).toBe("Alien (1979).mkv");
});

test("sorts and types a path with the keyboard only", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.press("Control+Alt+s");
  await app.left.expectSortedBy("Size", "asc");
  await app.press("Control+Alt+s");
  await app.left.expectSortedBy("Size", "desc");
  await app.press("Control+Alt+n");
  await app.left.expectSortedBy("Name", "asc");
  await app.press("Alt+l");
  await expect(app.left.pathField).toBeFocused();
  await app.press("Control+a");
  await app.type("/media/Movies");
  await app.press("Enter");
  await app.left.expectFolder("Movies");
  await app.left.expectFocused();
});

test("Escape in the path field leaves the selection alone and returns to the list", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.press("Insert");
  await expect(app.left.selectedRows).toHaveCount(1);
  await app.press("Alt+l");
  await expect(app.left.pathField).toBeFocused();
  await app.press("Escape");
  await expect(app.left.pathField).toHaveCount(0);
  await expect(app.left.selectedRows).toHaveCount(1);
  await app.left.expectFocused();
});

test("the settings dialog is modal: keys stay inside, Escape closes it and focus returns", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.left.expectFocused();
  await app.openSettings();
  // Four controls follow the first one (Save stays disabled until something changes); a modal
  // dialog may hand focus to the browser after the last, never to the page behind it.
  for (let index = 0; index < 4; index += 1) {
    await app.press("Tab");
    await app.settings.expectFocusInside();
  }
  // The app keymap does not act behind the dialog (a tab it opened would show once it closed).
  await app.press("Alt+t");
  await app.press("Escape");
  await expect(app.settings.dialog).toHaveCount(0);
  await expect(app.left.tabs).toHaveCount(1);
  await app.expectSettingsOpenerFocused();
  await app.press("Alt+t");
  await expect(app.left.tabs).toHaveCount(2);
});

test("open tabs and tabs after a reload follow the stored view defaults", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.openSettings();
  await app.settings.setShowHidden(true);
  await app.settings.save();
  // The open tab follows the changed default at once.
  await expect(app.left.row(".hidden")).toBeVisible();
  // After a reload the restored tab still follows it, and so does a new tab.
  await app.reload();
  await app.left.expectFolder("media");
  await expect(app.left.row(".hidden")).toBeVisible();
  await app.press("Alt+t");
  await expect(app.left.tabs).toHaveCount(2);
  await app.left.expectFolder("media");
  await expect(app.left.row(".hidden")).toBeVisible();
});
