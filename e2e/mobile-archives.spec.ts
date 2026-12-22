import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { writeZip } from "./fixtures/zip-file.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Zip archives on a phone (M5 L6): a tap opens an archive as a folder; More unpacks and packs, and
 * "Unpack" waits on the jobs bar until Start unpacks it where the user is then (ADR-0027). Where
 * More lists the plugin's commands (itself or a submenu) is the command categories module's
 * concern (`mobile-command-categories.spec.ts`).
 */
const MORE = "More actions";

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
  await app.menus.choosePluginCommand(MORE, "Unpack here", "tap");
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
    await app.menus.choosePluginCommand(MORE, "Unpack", "tap");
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
