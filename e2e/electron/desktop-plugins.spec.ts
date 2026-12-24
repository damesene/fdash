import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  DESKTOP_ROOT,
  desktopExecutable,
  desktopLog,
  launchDesktopApp,
  prepareDesktopTree,
} from "../fixtures/desktop-app.ts";
import { writeMediaFiles } from "../fixtures/media-files.ts";
import { FdashApp } from "../pages/fdash-app.ts";
import { zipFileEntries } from "../pages/folder-download-files.ts";
import { PluginsPage, POSTERS_PACKAGE } from "../pages/plugins-page.ts";
import { expectThumbnails } from "../pages/thumbnails-rows.ts";

/**
 * Plugins in the desktop app (ADR-0006, ADR-0041): their processes run on Electron's own executable as Node, for a
 * command, for a rendition and for a download, and a package is installed with a restart of the core.
 */
const WORK = join(DESKTOP_ROOT, "work");

async function launch() {
  const { dataDir } = prepareDesktopTree();
  const executable = desktopExecutable(test.info().config.metadata);
  const { app: electron, page } = await launchDesktopApp(dataDir, executable);
  const app = new FdashApp(page);
  await expect(app.left.row("big")).toBeVisible({ timeout: 30_000 });
  return { dataDir, electron, page, app };
}

test("runs plugins for commands, thumbnails and the download of a folder", async () => {
  const { dataDir, electron, app } = await launch();
  try {
    writeMediaFiles(join(WORK, "media"));
    await app.left.goTo("/work/media");
    await expectThumbnails(app.left, ["a-red.png", "b-wide.png"], ["guide.pdf"]);

    await app.left.goTo("/work/docs");
    await app.left.click("readme.txt");
    await app.left.list.press("Shift+F10");
    await app.menus.choose("File actions", "Pack into zip…");
    await app.plugins.fillField("Pack into zip", "Archive name", "bundle");
    await app.plugins.confirmForm("Pack into zip");
    await app.plugins.runPlan("Pack into a zip archive");
    await expect(app.left.row("bundle.zip")).toBeVisible();
    expect(zipFileEntries(join(WORK, "docs", "bundle.zip"))).toEqual({
      "readme.txt": "hello from the desktop app\n",
    });

    // Electron would ask where to save it.
    const target = join(DESKTOP_ROOT, "download.zip");
    const saved = electron.evaluate(
      ({ session }, path) =>
        new Promise<string>((resolve) => {
          session.defaultSession.once("will-download", (_event, item) => {
            item.setSavePath(path);
            item.once("done", (_done, state) => resolve(`${item.getFilename()} ${state}`));
          });
        }),
      target,
    );
    mkdirSync(join(WORK, "photos"));
    writeFileSync(join(WORK, "photos", "one.txt"), "1");
    await app.left.goTo("/work");
    await app.left.click("photos");
    await app.left.list.press("Shift+F10");
    await app.menus.choose("File actions", "Download");
    expect(await saved).toBe("photos.zip completed");
    expect(zipFileEntries(target)).toEqual({ "photos/": "", "photos/one.txt": "1" });
  } finally {
    await electron.close();
  }
  // Node's own warnings about its flags come from the plugin processes and are not the core's.
  const errors = desktopLog(dataDir).flatMap(({ name, level, msg }) =>
    name === "fdash" && Number(level) >= 50 ? [msg] : [],
  );
  expect(errors).toEqual([]);
});

test("uploads files, installs a plugin and restarts its core", async () => {
  const { dataDir, electron, page, app } = await launch();
  try {
    await app.left.goTo("/work/target");
    await app.left.expectFolder("target");
    await app.upload([
      { name: "one.txt", content: "1" },
      { name: "large.txt", content: "large ".repeat(500_000) },
    ]);
    await expect(app.left.row("one.txt")).toBeVisible();
    await expect(app.left.row("large.txt")).toBeVisible();
    await expect.poll(() => readFileSync(join(WORK, "target", "large.txt"), "utf8").length).toBe(3_000_000);

    const plugins = new PluginsPage(page);
    await app.openSettings();
    await app.settings.openPlugins();
    await plugins.install(POSTERS_PACKAGE);
    await plugins.expectListed(POSTERS_PACKAGE.name, ["Installs after restart"]);
    await plugins.restartNow();
    await app.openSettings();
    await app.settings.openPlugins();
    await plugins.expectListed(POSTERS_PACKAGE.name, ["Enabled", "Version 1.0.0"]);
  } finally {
    await electron.close();
  }
  const messages = desktopLog(dataDir).map(({ msg }) => msg);
  expect(messages).toContain("The fdash core asked for a restart");
});
