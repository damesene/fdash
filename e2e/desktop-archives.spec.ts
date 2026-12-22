import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { writeZip } from "./fixtures/zip-file.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Zip archives with the built-in archive-zip plugin (M5 L6): Enter opens an archive as a folder,
 * F5 copies a file out of it, "Unpack here" and "Pack into zip" run as previewed plans, and
 * "Unpack" waits on the jobs bar until Start unpacks it into the folder shown then (ADR-0027).
 * The plugin's commands are in the file menu's "Archive" submenu while two or more apply (owner
 * decision 2026-12-21), else the one that applies shows in the menu itself.
 */
const FILE_MENU = "File actions";
const ARCHIVE = "Archive";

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
  await app.menus.chooseIn(FILE_MENU, ARCHIVE, "Unpack here");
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
  await app.menus.chooseIn(FILE_MENU, ARCHIVE, "Unpack");
  await app.jobsBar.expectChips(["Unpack backup.zip"]);
  await expect(app.jobsBar.details("Unpack backup.zip")).toHaveAccessibleName(
    "Unpack backup.zip: Not started",
  );
  await app.left.click("other.zip");
  await app.left.list.press("Shift+F10");
  await app.menus.chooseIn(FILE_MENU, ARCHIVE, "Unpack");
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

test("shows plugin commands only where they apply (when clauses)", async ({ page }) => {
  writeZip("src", "docs.zip", { "readme.txt": "R" });
  mkdirSync(join(WORK_ROOT, "src", "inner"));
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  const menuOn = async (name: string) => {
    await app.left.click(name);
    await app.left.list.press("Shift+F10");
    await app.menus.expectOpen(FILE_MENU);
  };

  // A text file: no Unpack; Pack and Checksum apply, each the only one of its category, so in the
  // menu itself and no "Archive" submenu.
  await menuOn("a.txt");
  await app.menus.expectNoItem(FILE_MENU, "Unpack");
  await app.menus.expectNoItem(FILE_MENU, "Unpack here");
  await app.menus.expectNoItem(FILE_MENU, "Unpack to folder");
  await app.menus.expectNoItem(FILE_MENU, ARCHIVE);
  await app.menus.expectItem(FILE_MENU, "Pack into zip");
  await app.menus.expectItem(FILE_MENU, "SHA-256 checksums");
  // Plugin commands carry the plugin badge on their icon; the core's do not.
  await app.menus.expectPluginBadge(FILE_MENU, "Pack into zip", true);
  await app.menus.expectPluginBadge(FILE_MENU, "SHA-256 checksums", true);
  await app.menus.expectPluginBadge(FILE_MENU, "Rename", false);
  await app.menus.close(FILE_MENU);

  // A zip: Unpack (later, where it is started), Unpack here and Unpack to folder, with Pack in the
  // "Archive" submenu, each with the plugin badge.
  await menuOn("docs.zip");
  await app.menus.expectNoItem(FILE_MENU, "Unpack");
  await app.menus.openSubmenu(FILE_MENU, ARCHIVE, "hover");
  await app.menus.expectItems(ARCHIVE, ["Pack into zip", "Unpack", "Unpack here", "Unpack to folder"]);
  await app.menus.expectPluginBadge(ARCHIVE, "Unpack here", true);
  await app.menus.close(ARCHIVE);
  await app.menus.close(FILE_MENU);

  // A folder: no Checksum, but Pack.
  await menuOn("inner");
  await app.menus.expectNoItem(FILE_MENU, "SHA-256 checksums");
  await app.menus.expectItem(FILE_MENU, "Pack into zip");
  await app.menus.close(FILE_MENU);

  // Inside the archive (read-only): neither Pack nor Unpack, Checksum still hashes a file.
  await app.left.click("docs.zip");
  await app.left.list.press("Enter");
  await menuOn("readme.txt");
  await app.menus.expectNoItem(FILE_MENU, "Pack into zip");
  await app.menus.expectNoItem(FILE_MENU, "Unpack here");
  await app.menus.expectItem(FILE_MENU, "SHA-256 checksums");
  await app.menus.close(FILE_MENU);
});

test("lists the core's commands, a separator and the Archive submenu, opened by hover or Right Arrow", async ({
  page,
}) => {
  writeZip("src", "pack.zip", { "one.txt": "1", "sub/two.txt": "2" });
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.mouse.holdRight(app.left.row("pack.zip"), app.menus.named(FILE_MENU));
  await app.menus.expectOpen(FILE_MENU);
  // The plugins' entries follow the core's after a separator, sorted by title: the category, then
  // Checksum's only command and the test plugin's commands in the menu itself.
  await app.menus.expectEntries(FILE_MENU, [
    "Open",
    "View",
    "Open with…",
    "Open in new tab",
    "Download",
    "Copy to clipboard",
    "Cut to clipboard",
    "Paste",
    "Rename",
    "Delete",
    "New folder",
    "Properties",
    "---",
    ARCHIVE,
    "SHA-256 checksums",
    "Propose a folder",
    "Slow task",
  ]);
  await app.menus.expectSubmenu(FILE_MENU, ARCHIVE);
  await app.menus.expectNoItem(FILE_MENU, "Unpack here");

  // The mouse over it opens the flyout beside it with the plugin's four commands.
  await app.menus.openSubmenu(FILE_MENU, ARCHIVE, "hover");
  await app.menus.expectItems(ARCHIVE, ["Pack into zip", "Unpack", "Unpack here", "Unpack to folder"]);
  await app.menus.expectBeside(ARCHIVE, FILE_MENU);
  // Left Arrow closes the flyout and keeps the menu; Right Arrow opens it again.
  await app.menus.closeSubmenuWithLeftArrow(ARCHIVE, "Unpack");
  await app.menus.expectOpen(FILE_MENU);
  await app.menus.openSubmenu(FILE_MENU, ARCHIVE, "keyboard");

  // Unpack here runs from the submenu.
  await app.menus.choose(ARCHIVE, "Unpack here");
  await app.menus.expectClosed(FILE_MENU);
  await app.plugins.runPlan("Unpack the archive");
  await expect(app.left.row("one.txt")).toBeVisible();
  await expect.poll(() => fileText("src", "sub", "two.txt")).toBe("2");
});
