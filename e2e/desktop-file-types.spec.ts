import { writeMediaFiles } from "./fixtures/media-files.ts";
import { test } from "./fixtures/test.ts";
import { writeViewerFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { FileTypesPage } from "./pages/file-types-page.ts";
import { PluginsPage } from "./pages/plugins-page.ts";

/**
 * File types and their icons come from plugins (OQ-7): the built-in "File types" plugin names
 * images, audio, archives and the rest, and the list draws their icons as CSS masks; folders and
 * files no plugin names keep the core's generic icons, and so does every file while the plugin is
 * disabled. The read-only "File types" page of the settings shows what the plugins declare (OQ-11).
 */
// Pictures a rendition plugin covers may show thumbnails in place of their icons; the SVG has none.
const OWN = ["c-shape.svg", "guide.pdf", "song.mp3", "backup.tar.gz"];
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

test("the File types page lists each type with its viewers and follows Always use", async ({ page }) => {
  writeViewerFiles();
  const app = new FdashApp(page);
  const fileTypes = new FileTypesPage(page);
  await app.open();
  await app.openSettings();
  await app.settings.openFileTypes();
  await fileTypes.expectFacts("Image", {
    Extensions: ".jpg, .jpeg, .png, .gif, .webp, .bmp, .tif, .tiff, .svg, .heic, .heif, .avif, .raw, .ico",
    Plugin: "File types (built in)",
    Viewers:
      "Image viewer (default for .jpg, .jpeg, .png, .gif, .webp, .bmp, .svg, .avif, .ico); Text viewer",
  });
  await fileTypes.expectFacts("Text", {
    Extensions: ".txt, .md, .log, .nfo, .srt, .csv, .ts",
    "MIME types": "None",
    Content: "Text (priority 10)",
    Viewers: "Text viewer (default for .txt, .md, .nfo, .srt, .csv, .ts); Log viewer (default for .log)",
  });
  await fileTypes.expectFacts("Archive", { Viewers: "None" });
  // Content rules (ADR-0034): bytes at offsets with their priority, highest first.
  await fileTypes.expectFacts("Video", {
    Content:
      "Bytes 47 at 0, 47 at 188, 47 at 376 (priority 60); Bytes 1A 45 DF A3 at 0 (priority 50); Bytes 66 74 79 70 at 4 (priority 50)",
  });
  // Closing it brings the settings back.
  await fileTypes.close();
  await app.settings.cancel();

  // "Always use" Text viewer for .log moves the default mark.
  await app.left.goTo("/work/texts");
  await app.left.cursorTo("app.log");
  await app.left.list.press("Shift+F10");
  await app.menus.choose("File actions", "Open with…");
  await app.viewers.choose("app.log", "Text viewer", ".log");
  await app.viewers.close("app.log");
  await app.openSettings();
  await app.settings.openFileTypes();
  await fileTypes.expectFacts("Text", { Viewers: "Text viewer (default); Log viewer" });
});
