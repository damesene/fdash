import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { writeZip } from "./fixtures/zip-file.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Zip archives with the built-in archive-zip plugin (M5 L6): Enter opens an archive as a folder,
 * F5 copies a file out of it, "Unpack here" and "Pack into zip" run as previewed plans.
 */
const FILE_MENU = "File actions";

function fileText(...names: string[]): string | null {
  const path = join(WORK_ROOT, ...names);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

test("opens a zip with Enter, browses a subfolder, copies a file out and goes back", async ({ page }) => {
  writeZip("src", "docs.zip", { "readme.txt": "R", "inner/deep.txt": "D", "empty/": "" });
  const app = new FdashApp(page);
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.click("docs.zip");
  await app.left.list.press("Enter");
  await expect(app.left.row("readme.txt")).toBeVisible();
  await expect(app.left.row("empty")).toBeVisible();
  await app.left.openWithDoubleClick("inner");
  await app.left.click("deep.txt");
  await app.press("F5");
  await expect(app.fileDialog.targetField("Copy")).toHaveValue("/work/dst");
  await app.fileDialog.confirm("Copy");
  await expect(app.right.row("deep.txt")).toBeVisible();
  expect(fileText("dst", "deep.txt")).toBe("D");
  await app.left.list.press("Backspace");
  await app.left.list.press("Backspace");
  await app.left.expectFolder("src");
  await app.left.expectCursor("docs.zip");
});

test("unpacks a zip here and packs two files into a new zip that opens", async ({ page }) => {
  writeZip("src", "pack.zip", { "one.txt": "1", "sub/two.txt": "2" });
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.click("pack.zip");
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Unpack here");
  await app.plugins.runPlan("Unpack the archive");
  await expect(app.left.row("one.txt")).toBeVisible();
  await expect.poll(() => fileText("src", "sub", "two.txt")).toBe("2");

  await app.left.click("a.txt", ["Control"]);
  await app.left.click("b.txt", ["Control"]);
  await app.left.expectSelected(["a.txt", "b.txt"]);
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Pack into zip");
  await app.plugins.runPlan("Pack into a zip archive");
  await expect(app.left.row("src.zip")).toBeVisible();
  await app.left.click("src.zip");
  await app.left.list.press("Enter");
  await expect(app.left.row("a.txt")).toBeVisible();
  await expect(app.left.row("b.txt")).toBeVisible();
});
