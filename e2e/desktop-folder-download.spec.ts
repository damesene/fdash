import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { FileTypesPage } from "./pages/file-types-page.ts";
import { writeRandomFile, writeWorkFiles, zipEntries } from "./pages/folder-download-files.ts";
import { PluginsPage } from "./pages/plugins-page.ts";

/**
 * Download of a folder or several items (owner decision 2026-12-21, ADR-0033; the folder download
 * module): the Zip archives plugin packs them while the browser receives the file, as a job with
 * an X to cancel. Without an enabled plugin that packs, Download is not offered for a folder.
 */
const FILE_MENU = "File actions";

test("downloads a folder and two marked files as zip archives with their files", async ({ page }) => {
  writeWorkFiles({ "src/photos/one.txt": "1", "src/photos/sub/two.txt": "2" });
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.click("photos");
  await app.left.list.press("Shift+F10");
  const folder = await app.download(() => app.menus.choose(FILE_MENU, "Download"));
  expect(folder.suggestedFilename()).toBe("photos.zip");
  expect(await zipEntries(folder)).toEqual({
    "photos/": "",
    "photos/one.txt": "1",
    "photos/sub/": "",
    "photos/sub/two.txt": "2",
  });

  await app.left.click("a.txt", ["Control"]);
  await app.left.click("b.txt", ["Control"]);
  await app.left.expectSelected(["a.txt", "b.txt"]);
  await app.left.list.press("Shift+F10");
  const items = await app.download(() => app.menus.choose(FILE_MENU, "Download"));
  expect(items.suggestedFilename()).toBe("src.zip");
  expect(await zipEntries(items)).toEqual({ "a.txt": "A", "b.txt": "B" });
});

test("cancels a download with the X of its job", async ({ page }) => {
  writeRandomFile("src/large/random.bin", 256);
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.click("large");
  await app.left.list.press("Shift+F10");
  const download = await app.download(() => app.menus.choose(FILE_MENU, "Download"));
  await app.jobsBar.button('Download "large" as large.zip', "Cancel").click();
  expect(await download.failure()).not.toBeNull();
  await app.jobsBar.expectChips([]);
});

test("offers no Download for a folder while Zip archives is disabled", async ({ page }) => {
  const app = new FdashApp(page);
  const plugins = new PluginsPage(page);
  await app.open();
  await app.left.goTo("/work");
  await app.left.click("src");
  await app.left.list.press("Shift+F10");
  await app.menus.expectItem(FILE_MENU, "Download");
  await app.menus.close(FILE_MENU);

  await app.openSettings();
  await app.settings.openPlugins();
  await plugins.setEnabled("Zip archives", false);
  await plugins.close();
  await app.settings.cancel();

  await app.left.click("src");
  await app.left.list.press("Shift+F10");
  await app.menus.expectOpen(FILE_MENU);
  await app.menus.expectNoItem(FILE_MENU, "Download");
});

test("the File types page lists the download formats, none while Zip archives is disabled", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const plugins = new PluginsPage(page);
  const fileTypes = new FileTypesPage(page);
  await app.open();
  await app.openSettings();
  await app.settings.openFileTypes();
  await fileTypes.expectFacts("Download formats", { "Zip archive (Zip archives)": ".zip, used by Download" });
  await fileTypes.close();

  await app.settings.openPlugins();
  await plugins.setEnabled("Zip archives", false);
  await plugins.close();
  await app.settings.openFileTypes();
  await fileTypes.expectAbsent("Download formats");
});
