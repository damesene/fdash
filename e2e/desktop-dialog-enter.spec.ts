import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Enter runs a dialog's primary action (owner decision 2026-12-21), decided once in the ui-kit
 * dialog: Enter deletes in the delete dialog; Tab to Cancel and Enter cancels; Escape cancels; a
 * disabled primary action does nothing.
 */

async function openSrc(app: FdashApp): Promise<void> {
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
}

test("Enter in the delete dialog deletes the file", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.left.click("a.txt");
  await app.press("F8");
  await app.fileDialog.expectOpen("Delete");
  await app.press("Enter");
  await app.fileDialog.expectClosed("Delete");
  await expect(app.left.row("a.txt")).toBeHidden();
  expect(existsSync(join(WORK_ROOT, "src", "a.txt"))).toBe(false);
});

test("Tab to Cancel and Enter, or Escape, close the delete dialog and keep the file", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.left.click("a.txt");
  await app.press("F8");
  await app.fileDialog.expectFocusedButton("Delete", "Delete");
  await app.press("Shift+Tab");
  await app.fileDialog.expectFocusedButton("Delete", "Cancel");
  await app.press("Enter");
  await app.fileDialog.expectClosed("Delete");
  await app.press("F8");
  await app.fileDialog.expectOpen("Delete");
  await app.press("Escape");
  await app.fileDialog.expectClosed("Delete");
  await expect(app.left.row("a.txt")).toBeVisible();
  expect(existsSync(join(WORK_ROOT, "src", "a.txt"))).toBe(true);
});

test("Enter in the rename field renames, and does nothing while the name is unchanged", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.left.click("a.txt");
  await app.press("Shift+F6");
  await app.fileDialog.expectOpen("Rename");
  // The name as it was: Rename is disabled, so Enter keeps the dialog open.
  await app.press("Enter");
  await app.fileDialog.expectOpen("Rename");
  await app.fileDialog.fillName("Rename", "renamed.txt");
  await app.press("Enter");
  await app.fileDialog.expectClosed("Rename");
  await expect(app.left.row("renamed.txt")).toBeVisible();
});
