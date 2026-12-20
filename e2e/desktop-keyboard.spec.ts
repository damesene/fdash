import { readFileSync } from "node:fs";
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
}

test("opens folders with Enter and returns with Backspace, cursor on the folder left", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  expect((await app.left.rowNames())[0]).toBe("Documents");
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

test("shows hidden files with Alt+H and refreshes with Alt+R", async ({ page }) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await expect(app.left.row(".hidden")).toHaveCount(0);
  await app.press("Alt+h");
  await expect(app.left.row(".hidden")).toBeVisible();
  await app.press("Alt+r");
  await expect(app.left.rows).toHaveCount(10);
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
  await app.press("F5", "F3", "F7", "F8");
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

test("saves settings, applying the change on top of one made elsewhere meanwhile", async ({
  page,
  request,
}) => {
  const app = new FdashApp(page);
  await openMedia(app);
  await app.openSettings();
  await app.settings.chooseTheme("Dark");
  // Another device changes the settings while the dialog is open.
  const other = await request.patch("/api/v1/me/settings", {
    headers: { "x-fdash": "1", "if-match": '"0"' },
    data: { dateFormat: "iso" },
  });
  expect(other.status()).toBe(200);
  await app.settings.save();
  await expect(app.notice).toHaveText("The settings were changed elsewhere; your change was applied on top.");
  const stored: unknown = await (await request.get("/api/v1/me/settings")).json();
  expect(stored).toMatchObject({ revision: 2, settings: { theme: "dark", dateFormat: "iso" } });
});
