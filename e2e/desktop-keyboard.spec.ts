import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The M2 acceptance suite (brief 16): browsing the desktop layout with the keyboard only, in
 * Chromium. The fixture tree comes from `e2e/fixtures/make-e2e-root.mjs`.
 */

async function openMedia(app: FdashApp): Promise<void> {
  await app.open();
  await app.left.expectFocused();
  await app.left.expectCursor("archive");
  await app.type("me");
  await app.left.expectCursor("media");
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

test("sorts folders first and names naturally, shows escaped and special names", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  expect(await app.left.rowNames()).toEqual([
    "Documents",
    "Movies",
    "Music",
    "b2.txt",
    "b10.txt",
    "bad\\xFF.txt",
    "colon: name.txt",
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

test("selects with Insert, Space, Shift+arrows and Ctrl+A, clears with Escape", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.press("End", "Insert", "Home", "Space");
  await expect(app.left.selectedRows).toHaveCount(2);
  await app.left.expectCursor("Movies");
  await expect(app.left.status).toContainText("2 of 9 selected");
  await app.press("Escape");
  await expect(app.left.selectedRows).toHaveCount(0);
  await app.press("Shift+ArrowDown", "Shift+ArrowDown");
  await expect(app.left.selectedRows).toHaveCount(3);
  await app.press("Control+a");
  await expect(app.left.selectedRows).toHaveCount(9);
  await app.press("Escape");
  await expect(app.left.selectedRows).toHaveCount(0);
});

test("jumps by typing the start of a name (quick search)", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.type("rea");
  await app.left.expectCursor("readme.txt");
  await expect(app.left.status).toContainText("Quick search: rea");
  await app.type("x");
  await app.left.expectCursor("readme.txt");
  // Escape ends the search (so does a pause); the next letters start a new one.
  await app.press("Escape");
  await app.type("b1");
  await app.left.expectCursor("b10.txt");
});

test("shows hidden files with Alt+H", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await expect(app.left.row(".hidden")).toHaveCount(0);
  await app.press("Alt+h");
  await expect(app.left.row(".hidden")).toBeVisible();
  await expect(app.left.rows).toHaveCount(10);
});

test("shows a file created meanwhile after Alt+R", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.type("mu");
  await app.press("Enter");
  await app.left.expectFolder("Music");
  await app.left.expectEmptyFolder();
  const created = resolve(".test-tmp/e2e-root/Music/new song.flac");
  writeFileSync(created, "");
  try {
    await app.press("Alt+r");
    await expect(app.left.row("new song.flac")).toBeVisible();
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

test("keeps the browser's own function keys away (F3, F5, F7 do not reload or search)", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.press("Alt+t");
  await expect(app.left.tabs).toHaveCount(2);
  // F7 opens the new folder dialog; F8 and F5 pressed in it still never reach the browser.
  for (const key of ["F5", "F3", "F7", "F8", "F5"])
    expect(await app.pressIsKeptFromBrowser(key), key).toBe(true);
  await app.fileDialog.expectOpen("New folder");
  // A reload would have reset the workspace to one tab per panel.
  await expect(app.left.tabs).toHaveCount(2);
  await expect(app.functionKey("Copy")).toBeDisabled();
});

test("downloads the file under the cursor with Enter", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.type("readme");
  await app.left.expectCursor("readme.txt");
  const file = await app.download(() => app.press("Enter"));
  expect(file.suggestedFilename()).toBe("readme.txt");
  expect(readFileSync(await file.path(), "utf8")).toBe("fdash end-to-end fixture\n");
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

test("saves settings on top of a change made elsewhere meanwhile, learned live or from a conflict", async ({
  page,
  request,
}) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.openSettings();
  await app.settings.chooseTheme("Dark");
  // Another device changes the settings while the dialog is open.
  const before = await request.get("/api/v1/me/settings");
  const other = await request.patch("/api/v1/me/settings", {
    headers: { "x-fdash": "1", "if-match": before.headers().etag ?? "" },
    data: { dateFormat: "iso" },
  });
  expect(other.status()).toBe(200);
  await app.settings.save();
  // The other change usually arrives live (settings.changed) before saving; if not, the save meets a
  // conflict and is applied on top (unit-tested in use-settings.test.ts). Both keep both changes.
  await expect(app.notice).toHaveText(
    /^(Settings saved\.|The settings were changed elsewhere; your change was applied on top\.)$/,
  );
  await app.expectTheme("dark");
  const stored: unknown = await (await request.get("/api/v1/me/settings")).json();
  expect(stored).toMatchObject({ settings: { theme: "dark", dateFormat: "iso" } });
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
  await app.type("media:/Movies");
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
  // The app keymap does not act behind the dialog.
  await app.press("Alt+t");
  await expect(app.left.tabs).toHaveCount(1);
  await app.press("Escape");
  await expect(app.settings.dialog).toHaveCount(0);
  await app.expectSettingsButtonFocused();
  await app.press("Alt+t");
  await expect(app.left.tabs).toHaveCount(2);
});

test("open tabs and tabs after a reload follow the stored view defaults", async ({ page, request }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.openSettings();
  await app.settings.setShowHidden(true);
  await app.settings.save();
  try {
    // The open tab follows the changed default at once.
    await expect(app.left.row(".hidden")).toBeVisible();
    await app.open();
    await app.type("me");
    await app.press("Enter");
    await expect(app.left.row(".hidden")).toBeVisible();
  } finally {
    const current = await request.get("/api/v1/me/settings");
    await request.patch("/api/v1/me/settings", {
      headers: { "x-fdash": "1", "if-match": current.headers().etag ?? "" },
      data: { showHidden: false },
    });
  }
});
