import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The keyboard shortcuts page (owner decision 2026-12-20, brief 11.4): every binding can be
 * changed, conflicts ask, chords the browser keeps are refused, and the keymap is stored per user
 * on the server.
 */

async function openShortcuts(app: FdashApp): Promise<void> {
  await app.openSettings();
  await app.settings.openShortcuts();
  await expect(app.shortcuts.dialog).toBeVisible();
}

async function openWork(app: FdashApp): Promise<void> {
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
}

test("rebinds Copy to Ctrl+Shift+C, uses it, shows it as the hint and keeps it after a reload", async ({
  page,
  request,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  // An unsaved change in Settings survives a visit to the shortcuts page (M4-10).
  await app.openSettings();
  await app.settings.chooseTheme("Dark");
  await app.settings.openShortcuts();
  await expect(app.shortcuts.dialog).toBeVisible();
  await app.shortcuts.expectChords("Copy", ["F5"]);
  await app.shortcuts.record("Copy", "Control+Shift+C");
  await app.shortcuts.expectChords("Copy", ["F5", "Ctrl+Shift+C"]);
  await app.shortcuts.removeChord("Copy", "F5");
  await app.shortcuts.expectChords("Copy", ["Ctrl+Shift+C"]);
  await app.shortcuts.save();
  await app.settings.expectTheme("Dark");
  await app.settings.cancel();
  await expect(app.notice).toHaveText("Keyboard shortcuts saved.");

  // The function-key bar names the new key; F5 no longer copies, Ctrl+Shift+C does.
  await expect(app.functionKey("Copy")).toHaveText("Ctrl+Shift+C Copy");
  await app.left.click("a.txt");
  await app.press("F5");
  await expect(app.fileDialog.named("Copy")).toHaveCount(0);
  await app.press("Control+Shift+C");
  await app.fileDialog.expectOpen("Copy");
  await app.fileDialog.cancel("Copy");

  // Stored on the server: a reload keeps it.
  const stored = (await (await request.get("/api/v1/me/settings")).json()) as unknown;
  expect(stored).toMatchObject({ settings: { keymap: { "entry.copy": ["Ctrl+Shift+C"] } } });
  await app.reload();
  await app.left.expectFolder("src");
  await app.left.click("b.txt");
  await app.press("Control+Shift+C");
  await app.fileDialog.expectOpen("Copy");
});

test("a chord bound elsewhere asks first; Replace moves it, Cancel keeps it where it was", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  await openShortcuts(app);
  await app.shortcuts.record("Copy", "Control+c");
  await expect(app.shortcuts.message("Copy")).toContainText("Ctrl+C is also used by Copy to clipboard.");
  await app.shortcuts.answerConflict("Copy", "Cancel");
  await expect(app.shortcuts.message("Copy")).toHaveCount(0);
  await app.shortcuts.expectChords("Copy", ["F5"]);
  await app.shortcuts.expectChords("Copy to clipboard", ["Ctrl+C"]);

  await app.shortcuts.record("Copy", "Control+c");
  await app.shortcuts.answerConflict("Copy", "Replace");
  await app.shortcuts.expectChords("Copy", ["F5", "Ctrl+C"]);
  await app.shortcuts.expectChords("Copy to clipboard", []);
  await app.shortcuts.save();
  await app.settings.cancel();

  await app.left.click("a.txt");
  await app.press("Control+c");
  await app.fileDialog.expectOpen("Copy");
});

test("refuses a chord the browser keeps, and Escape cancels recording", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await openShortcuts(app);
  await app.shortcuts.record("Copy", "Control+w");
  await expect(app.shortcuts.message("Copy")).toContainText("Ctrl+W is kept by the browser");
  await app.shortcuts.expectChords("Copy", ["F5"]);

  // Escape ends recording, not the dialog.
  await app.shortcuts.startRecording("Rename");
  await expect(app.shortcuts.recordingButton).toBeFocused();
  await app.press("Escape");
  await expect(app.shortcuts.recordingButton).toHaveCount(0);
  await expect(app.shortcuts.dialog).toBeVisible();
  await app.shortcuts.expectChords("Rename", ["F2", "Shift+F6"]);
});

test("Reset brings F5 back to Copy, Reset all every default, and search finds commands by key", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  await openShortcuts(app);
  await app.shortcuts.removeChord("Copy", "F5");
  await app.shortcuts.removeChord("Rename", "F2");
  await app.shortcuts.save();
  await app.settings.cancel();
  await app.left.click("a.txt");
  await app.press("F5");
  await expect(app.fileDialog.named("Copy")).toHaveCount(0);

  await openShortcuts(app);
  await app.shortcuts.expectChords("Copy", []);
  await app.shortcuts.reset("Copy");
  await app.shortcuts.expectChords("Copy", ["F5"]);
  await app.shortcuts.search("shift+f6");
  await expect(app.shortcuts.row("Rename")).toBeVisible();
  await expect(app.shortcuts.row("Copy")).toHaveCount(0);
  await app.shortcuts.search("");
  await app.shortcuts.resetAll();
  await app.shortcuts.expectChords("Rename", ["F2", "Shift+F6"]);
  await app.shortcuts.save();
  await app.settings.cancel();

  await app.press("F5");
  await app.fileDialog.expectOpen("Copy");
});

test("lists a plugin command of a category as 'Category › Title' with its recommended keys", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await openShortcuts(app);
  await app.shortcuts.search("Unpack here");
  await expect(app.shortcuts.row("Archive › Unpack here")).toBeVisible();
  await expect(app.shortcuts.row("Unpack here")).toHaveCount(0);
  await app.shortcuts.search("SHA-256");
  await expect(app.shortcuts.row("Checksums › SHA-256 checksums")).toBeVisible();
});
