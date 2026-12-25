import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { writeZip } from "./fixtures/zip-file.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Command categories with a mouse (the feature module `command-categories`, owner decision
 * 2026-12-21): the built-in archive-zip plugin's commands are in the file menu's "Archive" submenu
 * while two or more apply, else the one that applies shows in the menu itself; the shortcuts page
 * lists them as "Category › Title".
 */
const FILE_MENU = "File actions";
const ARCHIVE = "Archive";

function fileText(...names: string[]): string | null {
  const path = join(WORK_ROOT, ...names);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

async function openShortcuts(app: FdashApp): Promise<void> {
  await app.openSettings();
  await app.settings.openShortcuts();
  await expect(app.shortcuts.dialog).toBeVisible();
}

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
  await app.menus.expectItem(FILE_MENU, "Pack into zip…");
  await app.menus.expectItem(FILE_MENU, "SHA-256 checksums");
  // Plugin commands carry the plugin badge on their icon; the core's do not.
  await app.menus.expectPluginBadge(FILE_MENU, "Pack into zip…", true);
  await app.menus.expectPluginBadge(FILE_MENU, "SHA-256 checksums", true);
  await app.menus.expectPluginBadge(FILE_MENU, "Rename", false);
  await app.menus.close(FILE_MENU);

  // A zip: Unpack (later, where it is started), Unpack here, Unpack to folder and Unpack to…, with Pack in the
  // "Archive" submenu, each with the plugin badge.
  await menuOn("docs.zip");
  await app.menus.expectNoItem(FILE_MENU, "Unpack");
  await app.menus.openSubmenu(FILE_MENU, ARCHIVE, "hover");
  await app.menus.expectItems(ARCHIVE, [
    "Pack into zip…",
    "Unpack",
    "Unpack here",
    "Unpack to folder",
    "Unpack to…",
  ]);
  await app.menus.expectPluginBadge(ARCHIVE, "Unpack here", true);
  await app.menus.close(ARCHIVE);
  await app.menus.close(FILE_MENU);

  // A folder: no Checksum, but Pack.
  await menuOn("inner");
  await app.menus.expectNoItem(FILE_MENU, "SHA-256 checksums");
  await app.menus.expectItem(FILE_MENU, "Pack into zip…");
  await app.menus.close(FILE_MENU);

  // Inside the archive (read-only): neither Pack nor Unpack, Checksum still hashes a file.
  await app.left.click("docs.zip");
  await app.left.list.press("Enter");
  await menuOn("readme.txt");
  await app.menus.expectNoItem(FILE_MENU, "Pack into zip…");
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
    "Greet",
    "Name a folder…",
    "Open the board",
    "Propose a folder",
    "Propose a folder tree",
    "Propose two folders",
    "Slow task",
  ]);
  await app.menus.expectSubmenu(FILE_MENU, ARCHIVE);
  await app.menus.expectNoItem(FILE_MENU, "Unpack here");

  // The mouse over it opens the flyout beside it with the plugin's five commands.
  await app.menus.openSubmenu(FILE_MENU, ARCHIVE, "hover");
  await app.menus.expectItems(ARCHIVE, [
    "Pack into zip…",
    "Unpack",
    "Unpack here",
    "Unpack to folder",
    "Unpack to…",
  ]);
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
