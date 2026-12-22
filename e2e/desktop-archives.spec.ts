import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { writeZip } from "./fixtures/zip-file.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Zip archives with the built-in archive-zip plugin (M5 L6): Enter opens an archive as a folder,
 * F5 copies a file out of it, "Unpack here" and "Pack into zip…" run as previewed plans, and
 * "Unpack" waits on the jobs bar until Start unpacks it into the folder shown then (ADR-0027).
 * Where a menu lists the plugin's commands (itself or a submenu) is the command categories
 * module's concern (`desktop-command-categories.spec.ts`).
 */
const FILE_MENU = "File actions";
const PACK_FORM = "Pack into zip";
const UNPACK_FORM = "Unpack to";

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

test("Download on a zip downloads the archive instead of opening it", async ({ page }) => {
  // Enter opens an archive as a folder; Download must not (owner report 2026-12-21).
  writeZip("src", "get.zip", { "inside.txt": "I" });
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.click("get.zip");
  await app.left.list.press("Shift+F10");
  const file = await app.download(() => app.menus.choose(FILE_MENU, "Download"));
  expect(file.suggestedFilename()).toBe("get.zip");
  await app.left.expectFolder("src");
  await expect(app.left.row("inside.txt")).toBeHidden();
});

test("unpacks a zip here and packs two files into a new zip that opens", async ({ page }) => {
  writeZip("src", "pack.zip", { "one.txt": "1", "sub/two.txt": "2" });
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.click("pack.zip");
  await app.left.list.press("Shift+F10");
  await app.menus.choosePluginCommand(FILE_MENU, "Unpack here");
  await app.plugins.runPlan("Unpack the archive");
  await expect(app.left.row("one.txt")).toBeVisible();
  await expect.poll(() => fileText("src", "sub", "two.txt")).toBe("2");

  await app.left.click("a.txt", ["Control"]);
  await app.left.click("b.txt", ["Control"]);
  await app.left.expectSelected(["a.txt", "b.txt"]);
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Pack into zip…");
  // The name is asked for in a form, suggested after the folder; ".zip" is added when missing.
  await app.plugins.expectField(PACK_FORM, "Archive name", "src.zip");
  await app.plugins.fillField(PACK_FORM, "Archive name", "bundle");
  await app.plugins.confirmForm(PACK_FORM);
  await app.plugins.runPlan("Pack into a zip archive");
  await expect(app.left.row("bundle.zip")).toBeVisible();
  await app.left.click("bundle.zip");
  await app.left.list.press("Enter");
  await expect(app.left.row("a.txt")).toBeVisible();
  await expect(app.left.row("b.txt")).toBeVisible();
});

test("Unpack to… asks for the folder to unpack into", async ({ page }) => {
  writeZip("src", "pack.zip", { "one.txt": "1" });
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.click("pack.zip");
  await app.left.list.press("Shift+F10");
  await app.menus.choosePluginCommand(FILE_MENU, "Unpack to…");
  await app.plugins.expectField(UNPACK_FORM, "Folder name", "pack");
  await app.plugins.fillField(UNPACK_FORM, "Folder name", "extracted");
  await app.plugins.confirmForm(UNPACK_FORM);
  await app.plugins.runPlan("Unpack the archive");
  await expect(app.left.row("extracted")).toBeVisible();
  await expect.poll(() => fileText("src", "extracted", "one.txt")).toBe("1");
});

test("Unpack waits on the jobs bar, survives a reload and unpacks where Start is pressed; Discard drops one", async ({
  page,
}) => {
  writeZip("src", "backup.zip", { "one.txt": "1", "sub/two.txt": "2" });
  writeZip("src", "other.zip", { "x.txt": "x" });
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.click("backup.zip");
  await app.left.list.press("Shift+F10");
  await app.menus.choosePluginCommand(FILE_MENU, "Unpack");
  await app.jobsBar.expectChips(["Unpack backup.zip"]);
  await expect(app.jobsBar.details("Unpack backup.zip")).toHaveAccessibleName(
    "Unpack backup.zip: Not started",
  );
  await app.left.click("other.zip");
  await app.left.list.press("Shift+F10");
  await app.menus.choosePluginCommand(FILE_MENU, "Unpack");
  await app.jobsBar.expectChips(["Unpack other.zip", "Unpack backup.zip"]);
  await app.jobsBar.expectAll("2 waiting to start", ["2"]);

  // The waiting jobs are kept by the core.
  await app.reload();
  await app.jobsBar.expectChips(["Unpack other.zip", "Unpack backup.zip"]);
  await app.jobsBar.button("Unpack other.zip", "Discard").click();
  await app.jobsBar.expectChips(["Unpack backup.zip"]);

  // Start unpacks into a folder named after the archive in the folder shown now.
  await app.left.goTo("/work/dst");
  await app.left.expectFolder("dst");
  await app.jobsBar.button("Unpack backup.zip", "Start").click();
  await app.jobsBar.expectChips([]);
  await expect.poll(() => fileText("dst", "backup", "sub", "two.txt")).toBe("2");
  expect(fileText("dst", "backup", "one.txt")).toBe("1");
  await expect(app.left.row("backup")).toBeVisible();
  expect(existsSync(join(WORK_ROOT, "dst", "other"))).toBe(false);
});
