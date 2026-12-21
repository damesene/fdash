import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { writeZip } from "./fixtures/zip-file.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/** Zip archives on a phone (M5 L6): a tap opens an archive as a folder; More unpacks and packs. */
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
  await app.menus.choose(MORE, "Unpack here");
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
  await app.menus.expectItem(MORE, "Pack into zip");
  await app.menus.expectItem(MORE, "SHA-256 checksums");
  await app.menus.expectPluginBadge(MORE, "Pack into zip", true);
  await app.menus.expectPluginBadge(MORE, "Refresh", false);
  await leave();

  await moreOn("docs.zip");
  await app.menus.expectItem(MORE, "Unpack here");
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
