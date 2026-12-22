import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { FileTypesPage } from "./pages/file-types-page.ts";
import { writeRandomFile, writeWorkFiles, zipEntries } from "./pages/folder-download-files.ts";
import { PluginsPage } from "./pages/plugins-page.ts";

/**
 * Download of a folder on a phone (owner decision 2026-12-21, ADR-0033; the folder download
 * module): More offers Download for a selected folder, the Zip archives plugin packs it while the
 * browser receives it, and the job's X cancels it. Without the plugin More offers none.
 */
const MORE = "More actions";

test("downloads a selected folder as a zip archive from More", async ({ page }) => {
  writeWorkFiles({ "src/photos/one.txt": "1", "src/photos/sub/two.txt": "2" });
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.longPressRow("photos");
  await app.single.action(MORE);
  const folder = await app.download(() => app.menus.choose(MORE, "Download"));
  expect(folder.suggestedFilename()).toBe("photos.zip");
  expect(await zipEntries(folder)).toEqual({
    "photos/": "",
    "photos/one.txt": "1",
    "photos/sub/": "",
    "photos/sub/two.txt": "2",
  });
});

test("cancels a download with the X of its job", async ({ page }) => {
  writeRandomFile("src/large/random.bin", 256);
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.longPressRow("large");
  await app.single.action(MORE);
  const download = await app.download(() => app.menus.choose(MORE, "Download"));
  await app.single.touch.tap(app.jobsBar.button('Download "large" as large.zip', "Cancel"));
  expect(await download.failure()).not.toBeNull();
  await app.jobsBar.expectChips([]);
});

test("offers no Download for a folder while Zip archives is disabled", async ({ page }) => {
  const app = new FdashApp(page);
  const plugins = new PluginsPage(page);
  const openMoreOnTwoFiles = async () => {
    await app.single.longPressRow("c.txt");
    await app.single.tapRowIcon("a.txt");
    await app.single.action(MORE);
    await app.menus.expectOpen(MORE);
  };
  await app.openSingle();
  await app.single.goTo("/work/src");
  await openMoreOnTwoFiles();
  await app.menus.expectItem(MORE, "Download");
  await app.menus.close(MORE);
  await app.single.done();

  await app.openSettings();
  await app.settings.openPlugins();
  await plugins.setEnabled("Zip archives", false);
  await plugins.close();
  await app.settings.cancel();

  await openMoreOnTwoFiles();
  await app.menus.expectNoItem(MORE, "Download");
});

test("the File types page lists the download formats on a phone", async ({ page }) => {
  const app = new FdashApp(page);
  const fileTypes = new FileTypesPage(page);
  await app.openSingle();
  await app.openSettings();
  await app.settings.openFileTypes();
  await fileTypes.expectFacts("Download formats", { "Zip archive (Zip archives)": ".zip, used by Download" });
  await fileTypes.close();
  await app.settings.cancel();
});
