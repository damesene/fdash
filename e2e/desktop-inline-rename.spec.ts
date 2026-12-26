import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT, writeManyFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { InlineRenameEditor } from "./pages/inline-rename.ts";
import { ListScrollbar } from "./pages/list-scrollbar.ts";

/**
 * Rename on a desktop edits the name in its row (owner decision 2026-12-22, Total Commander
 * style): F2 selects the base name, a further F2 toggles between all of it and the base name,
 * Ctrl+A is the browser's own, Enter renames, Escape and a click elsewhere cancel. A name that
 * cannot be used keeps the field open with the reason. List keys do not act while it is open.
 */

const exists = (path: string) => existsSync(join(WORK_ROOT, path));

async function openSrc(page: Page) {
  writeFileSync(join(WORK_ROOT, "src", "report.final.pdf"), "R");
  writeFileSync(join(WORK_ROOT, "src", "README"), "B");
  mkdirSync(join(WORK_ROOT, "src", "photos.2024"), { recursive: true });
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  return { app, editor: new InlineRenameEditor(app.left) };
}

test("F2 selects the base name, F2 toggles it with the whole name, Ctrl+A selects all natively", async ({
  page,
}) => {
  const { app, editor } = await openSrc(page);
  await app.left.click("report.final.pdf");
  await app.press("F2");
  await editor.expectOpen("report.final.pdf");
  await app.fileDialog.expectClosed("Rename");
  await editor.expectSelection("report.final.pdf", "report.final.pdf", "report.final");
  await app.press("F2");
  await editor.expectSelection("report.final.pdf", "report.final.pdf", "report.final.pdf");
  await app.press("F2");
  await editor.expectSelection("report.final.pdf", "report.final.pdf", "report.final");
  // Ctrl+A is the field's: the whole name, and no file row gets selected.
  await app.press("Control+a");
  await editor.expectSelection("report.final.pdf", "report.final.pdf", "report.final.pdf");
  await app.left.expectSelected([]);
  await app.press("Escape");

  // A folder and a name without a dot have no extension: all of the name (dot files: unit tests).
  await app.left.click("photos.2024");
  await app.press("F2");
  await editor.expectSelection("photos.2024", "photos.2024", "photos.2024");
  await app.press("Escape");
  await app.left.click("README");
  await app.press("F2");
  await editor.expectSelection("README", "README", "README");
});

test("F2 and the context menu key show the file they are for when the list was scrolled away from it", async ({
  page,
}) => {
  writeManyFiles("many", 3000);
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/many");
  const editor = new InlineRenameEditor(app.left);
  const scrollbar = new ListScrollbar(app.left.list);
  await scrollbar.expectReal(3001);
  await app.press("Home");
  await app.press("ArrowDown");
  await scrollbar.dragTo(0.5);
  await scrollbar.expectReal(3001);
  await app.press("F2");
  await editor.expectOpen("file-001.txt");
  await expect.poll(() => scrollbar.topRow()).toBe(1);
  await app.press("Escape");
  await editor.expectClosed("file-001.txt");

  await scrollbar.dragTo(0.5);
  await scrollbar.expectReal(3001);
  await app.press("Shift+F10");
  const menu = await app.menus.placeOf("File actions");
  // The list has no roles while the menu is open.
  await app.press("Escape");
  await app.menus.expectClosed("File actions");
  await expect.poll(() => scrollbar.topRow()).toBe(1);
  const row = await app.left.row("file-001.txt").boundingBox();
  const below = menu.y - ((row?.y ?? 0) + (row?.height ?? 0));
  expect(Math.abs(below), "the menu opened right below the row").toBeLessThan(row?.height ?? 0);
});

test("Enter renames, the row shows the new name and the cursor stays on it", async ({ page }) => {
  const { app, editor } = await openSrc(page);
  await app.left.click("a.txt");
  await app.press("F2");
  await editor.expectOpen("a.txt");
  // The base name is selected: typing replaces it and keeps the extension.
  await page.keyboard.type("zeta");
  await editor.expectSelection("a.txt", "zeta.txt", "");
  await app.press("Enter");
  await editor.expectClosed("a.txt");
  await expect(app.left.row("zeta.txt")).toBeVisible();
  await expect(app.left.row("a.txt")).toBeHidden();
  await editor.expectCursorOn("zeta.txt");
  await expect(app.left.list).toBeFocused();
  expect(readFileSync(join(WORK_ROOT, "src", "zeta.txt"), "utf8")).toBe("A");
});

test("Escape cancels and keeps the name; an unchanged name does nothing", async ({ page }) => {
  const { app, editor } = await openSrc(page);
  await app.left.click("b.txt");
  await app.press("F2");
  await editor.fill("b.txt", "other.txt");
  await app.press("Escape");
  await editor.expectClosed("b.txt");
  await expect(app.left.row("b.txt")).toBeVisible();
  await expect(app.left.list).toBeFocused();
  await app.press("F2");
  await app.press("Enter");
  await editor.expectClosed("b.txt");
  await expect(app.left.list).toBeFocused();
  expect(exists("src/b.txt")).toBe(true);
  expect(exists("src/other.txt")).toBe(false);
});

test("a click elsewhere cancels the edit", async ({ page }) => {
  const { app, editor } = await openSrc(page);
  await app.left.click("b.txt");
  await app.press("F2");
  await editor.fill("b.txt", "clicked.txt");
  await app.left.click("c.txt");
  await editor.expectClosed("b.txt");
  await expect(app.left.row("b.txt")).toBeVisible();
  await expect(app.left.row("clicked.txt")).toBeHidden();
  expect(exists("src/b.txt")).toBe(true);
});

test("a name that exists or cannot be a name keeps the field open with the reason", async ({ page }) => {
  const { app, editor } = await openSrc(page);
  await app.left.click("a.txt");
  await app.press("F2");
  await editor.fill("a.txt", "b.txt");
  await app.press("Enter");
  await editor.expectError("a.txt", "An item named “b.txt” exists already.");
  await expect(editor.field("a.txt")).toBeFocused();
  await editor.fill("a.txt", "x/y");
  await app.press("Enter");
  await editor.expectError("a.txt", /cannot be a name/);
  // Fixed, it renames.
  await editor.fill("a.txt", "fixed.txt");
  await app.press("Enter");
  await expect(app.left.row("fixed.txt")).toBeVisible();
  expect(exists("src/b.txt")).toBe(true);
});

test("list keys do not act while the field is open", async ({ page }) => {
  const { app, editor } = await openSrc(page);
  await app.left.click("a.txt");
  const rows = await app.left.rows.count();
  await app.press("F2");
  await editor.fill("a.txt", "");
  // Typing goes into the field: nothing narrows the list, Space and Insert mark nothing.
  await page.keyboard.type("new name");
  await app.press("Insert", "ArrowDown", "Home");
  await editor.expectOpen("a.txt");
  await expect(editor.field("a.txt")).toHaveValue("new name");
  await expect(app.left.rows).toHaveCount(rows);
  await app.left.expectSelected([]);
  await app.press("Escape");
  await editor.expectCursorOn("a.txt");
});
