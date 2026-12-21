import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { writeZip } from "./fixtures/zip-file.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Zip archives on a phone (M5 L6): a tap opens an archive as a folder; More unpacks and packs, and
 * "Unpack" waits on the jobs bar until Start unpacks it where the user is then (ADR-0027). The
 * plugin's commands are in More's "Archive" submenu while two or more apply: a tap drills the
 * sheet into it (owner decision 2026-12-21).
 */
const MORE = "More actions";
const ARCHIVE = "Archive";

test("opens a zip with a tap and browses a subfolder", async ({ page }) => {
  writeZip("src", "docs.zip", { "readme.txt": "R", "inner/deep.txt": "D" });
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.tapRow("docs.zip");
  await expect(app.single.row("readme.txt")).toBeVisible();
  await app.single.tapRow("inner");
  await expect(app.single.row("deep.txt")).toBeVisible();
});

test("unpacks a zip here and packs two files from More", async ({ page }) => {
  writeZip("src", "pack.zip", { "one.txt": "1" });
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.longPressRow("pack.zip");
  await app.single.action(MORE);
  await app.menus.chooseIn(MORE, ARCHIVE, "Unpack here", "tap");
  await app.plugins.runPlan("Unpack the archive");
  await expect(app.single.row("one.txt")).toBeVisible();

  await app.single.longPressRow("a.txt");
  await app.single.tapRowIcon("b.txt");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "Pack into zip");
  await app.plugins.runPlan("Pack into a zip archive");
  await expect(app.single.row("src.zip")).toBeVisible();
  await expect.poll(() => existsSync(join(WORK_ROOT, "src", "src.zip"))).toBe(true);
  expect(readFileSync(join(WORK_ROOT, "src", "one.txt"), "utf8")).toBe("1");
});

test("Unpack from More waits on the jobs bar, survives a reload and unpacks where Start is tapped", async ({
  page,
}) => {
  writeZip("src", "backup.zip", { "one.txt": "1", "sub/two.txt": "2" });
  writeZip("src", "other.zip", { "x.txt": "x" });
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  for (const zip of ["backup.zip", "other.zip"]) {
    await app.single.longPressRow(zip);
    await app.single.action(MORE);
    await app.menus.chooseIn(MORE, ARCHIVE, "Unpack", "tap");
    await app.single.done();
  }
  await app.jobsBar.expectChips(["Unpack other.zip", "Unpack backup.zip"]);
  await app.jobsBar.expectTargets("Unpack backup.zip", "Start", "Discard");

  await page.reload();
  await app.jobsBar.expectChips(["Unpack other.zip", "Unpack backup.zip"]);
  await app.single.touch.tap(app.jobsBar.button("Unpack other.zip", "Discard"));
  await app.jobsBar.expectChips(["Unpack backup.zip"]);

  await app.single.goTo("/work/dst");
  await app.single.touch.tap(app.jobsBar.button("Unpack backup.zip", "Start"));
  await app.jobsBar.expectChips([]);
  await expect(app.single.row("backup")).toBeVisible();
  await expect.poll(() => existsSync(join(WORK_ROOT, "dst", "backup", "sub", "two.txt"))).toBe(true);
  expect(readFileSync(join(WORK_ROOT, "dst", "backup", "one.txt"), "utf8")).toBe("1");
});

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
  await app.menus.expectItem(MORE, "Pack into zip");
  await app.menus.expectItem(MORE, "SHA-256 checksums");
  await app.menus.expectPluginBadge(MORE, "Pack into zip", true);
  await app.menus.expectPluginBadge(MORE, "Refresh", false);
  await leave();

  await moreOn("docs.zip");
  await app.menus.expectNoItem(MORE, "Unpack");
  await app.menus.openSubmenu(MORE, ARCHIVE, "tap");
  await app.menus.expectItems(ARCHIVE, ["Pack into zip", "Unpack", "Unpack here", "Unpack to folder"]);
  await app.menus.expectPluginBadge(ARCHIVE, "Unpack here", true);
  await app.menus.backRow(ARCHIVE).tap();
  await leave();

  await moreOn("inner");
  await app.menus.expectNoItem(MORE, "SHA-256 checksums");
  await app.menus.expectItem(MORE, "Pack into zip");
  await leave();

  await app.single.tapRow("docs.zip");
  await moreOn("readme.txt");
  await app.menus.expectNoItem(MORE, "Pack into zip");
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
  await app.menus.expectItems(ARCHIVE, ["Pack into zip", "Unpack", "Unpack here", "Unpack to folder"]);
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
