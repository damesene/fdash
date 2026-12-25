import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { desktopLog } from "../fixtures/desktop-app.ts";
import { DESKTOP_WORK, expectNoCoreErrors, launchOnWork } from "../fixtures/desktop-work.ts";
import { PluginsPage, POSTERS_PACKAGE } from "../pages/plugins-page.ts";
import { zipFileEntries } from "../pages/zip-files.ts";

/**
 * Plugins in the desktop app (ADR-0006, ADR-0041): their processes run for a
 * command, and a package is installed with a restart of the core.
 */
test("runs plugins for commands", async () => {
  const { dataDir, electron, app } = await launchOnWork();
  try {
    await app.left.goTo("/work/docs");
    await app.left.click("readme.txt");
    await app.left.list.press("Shift+F10");
    await app.menus.choose("File actions", "Pack into zip…");
    await app.plugins.fillField("Pack into zip", "Archive name", "bundle");
    await app.plugins.confirmForm("Pack into zip");
    await app.plugins.runPlan("Pack into a zip archive");
    await expect(app.left.row("bundle.zip")).toBeVisible();
    expect(zipFileEntries(join(DESKTOP_WORK, "docs", "bundle.zip"))).toEqual({
      "readme.txt": "hello from the desktop app\n",
    });
  } finally {
    await electron.close();
  }
  expectNoCoreErrors(dataDir);
});

test("uploads files, installs a plugin and restarts its core", async () => {
  const { dataDir, electron, page, app } = await launchOnWork();
  try {
    await app.left.goTo("/work/target");
    await app.left.expectFolder("target");
    await app.upload([
      { name: "one.txt", content: "1" },
      { name: "large.txt", content: "large ".repeat(500_000) },
    ]);
    await expect(app.left.row("one.txt")).toBeVisible();
    await expect(app.left.row("large.txt")).toBeVisible();
    await expect
      .poll(() => readFileSync(join(DESKTOP_WORK, "target", "large.txt"), "utf8").length)
      .toBe(3_000_000);

    const plugins = new PluginsPage(page);
    await app.openSettings();
    await app.settings.openPlugins();
    await plugins.install(POSTERS_PACKAGE);
    await plugins.expectListed(POSTERS_PACKAGE.name, ["Installs after restart"]);
    await plugins.restartNow();
    await app.openSettings();
    await app.settings.openPlugins();
    await plugins.expectEnabled(POSTERS_PACKAGE.name, true);
    await plugins.expectListed(POSTERS_PACKAGE.name, ["1.0.0"]);
  } finally {
    await electron.close();
  }
  const messages = desktopLog(dataDir).map(({ msg }) => msg);
  expect(messages).toContain("The fdash core asked for a restart");
});
