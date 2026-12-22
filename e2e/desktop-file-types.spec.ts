import { writeMediaFiles } from "./fixtures/media-files.ts";
import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PluginsPage } from "./pages/plugins-page.ts";

/**
 * File types and their icons come from plugins (OQ-7): the built-in "File types" plugin names
 * images, audio, archives and the rest, and the list draws their icons as CSS masks; folders and
 * files no plugin names keep the core's generic icons, and so does every file while the plugin is
 * disabled.
 */
const OWN = ["a-red.png", "c-shape.svg", "guide.pdf", "song.mp3", "backup.tar.gz"];
const GENERIC = ["album.jpg", "data.bin"];

test("draws the File types plugin's icons, and the generic ones while it is disabled", async ({ page }) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  const plugins = new PluginsPage(page);
  await app.open();
  await app.left.goTo("/work/media");
  await app.left.expectTypeIcons(OWN, GENERIC);

  await app.openSettings();
  await app.settings.openPlugins();
  await plugins.setEnabled("File types", false);
  await plugins.close();
  await app.settings.cancel();
  await app.left.expectTypeIcons([], [...OWN, ...GENERIC]);
});
