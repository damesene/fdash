import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { writeZip } from "./fixtures/zip-file.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Command categories on a phone (the feature module `command-categories`, owner decision
 * 2026-12-21): the built-in archive-zip plugin's commands are in More's "Archive" submenu while two
 * or more apply, else the one that applies shows in More itself; a tap drills the sheet into it.
 */
const MORE = "More actions";
const ARCHIVE = "Archive";

test("More lists plugin commands only where they apply (when clauses)", async ({ page }) => {
  writeZip("src", "docs.zip", { "readme.txt": "R" });
  mkdirSync(join(WORK_ROOT, "src", "inner"));
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  const moreOn = async (name: string) => {
    await app.single.longPressRow(name);
    await app.single.action(MORE);
    await app.menus.expectOpen(MORE);
  };
  const leave = async () => {
    await app.menus.close(MORE);
    await app.single.done();
  };

  await moreOn("a.txt");
  await app.menus.expectNoItem(MORE, "Unpack here");
  await app.menus.expectNoItem(MORE, ARCHIVE);
  await app.menus.expectItem(MORE, "Pack into zip…");
  await app.menus.expectItem(MORE, "SHA-256 checksums");
  await app.menus.expectPluginBadge(MORE, "Pack into zip…", true);
  await app.menus.expectPluginBadge(MORE, "Refresh", false);
  await leave();

  await moreOn("docs.zip");
  await app.menus.expectNoItem(MORE, "Unpack");
  await app.menus.openSubmenu(MORE, ARCHIVE, "tap");
  await app.menus.expectItems(ARCHIVE, [
    "Pack into zip…",
    "Unpack",
    "Unpack here",
    "Unpack to folder",
    "Unpack to…",
  ]);
  await app.menus.expectPluginBadge(ARCHIVE, "Unpack here", true);
  await app.menus.backRow(ARCHIVE).tap();
  await leave();

  await moreOn("inner");
  await app.menus.expectNoItem(MORE, "SHA-256 checksums");
  await app.menus.expectItem(MORE, "Pack into zip…");
  await leave();

  await app.single.tapRow("docs.zip");
  await moreOn("readme.txt");
  await app.menus.expectNoItem(MORE, "Pack into zip…");
  await app.menus.expectNoItem(MORE, "Unpack here");
  await app.menus.expectItem(MORE, "SHA-256 checksums");
});

test("More drills into the Archive submenu; the back row and Back return before Back closes", async ({
  page,
}) => {
  writeZip("src", "pack.zip", { "one.txt": "1" });
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.longPressRow("pack.zip");
  await app.single.action(MORE);
  await app.menus.expectSubmenu(MORE, ARCHIVE);
  await app.menus.expectNoItem(MORE, "Unpack here");

  // A tap drills in under a back row; the row returns.
  await app.menus.openSubmenu(MORE, ARCHIVE, "tap");
  await app.menus.expectItems(ARCHIVE, [
    "Pack into zip…",
    "Unpack",
    "Unpack here",
    "Unpack to folder",
    "Unpack to…",
  ]);
  await expect(app.menus.backRow(ARCHIVE)).toBeVisible();
  await app.menus.backRow(ARCHIVE).tap();
  await app.menus.expectClosed(ARCHIVE);
  await app.menus.expectSubmenu(MORE, ARCHIVE);

  // Back returns to the parent level first, then closes the sheet.
  await app.menus.openSubmenu(MORE, ARCHIVE, "tap");
  await app.goBack();
  await app.menus.expectClosed(ARCHIVE);
  await app.menus.expectSubmenu(MORE, ARCHIVE);
  await app.goBack();
  await app.menus.expectClosed(MORE);
  await app.single.expectFolder("src");

  // An item of the submenu runs.
  await app.single.action(MORE);
  await app.menus.chooseIn(MORE, ARCHIVE, "Unpack here", "tap");
  await app.menus.expectClosed(ARCHIVE);
  await app.plugins.runPlan("Unpack the archive");
  await expect(app.single.row("one.txt")).toBeVisible();
});
