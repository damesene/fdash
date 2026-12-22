import { writeMediaFiles } from "./fixtures/media-files.ts";
import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { FileTypesPage } from "./pages/file-types-page.ts";

/** The phone's two-line rows draw the same file type icons from plugins as the desktop (OQ-7). */
test("draws the File types plugin's icons in the two-line rows", async ({ page }) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.openSingle();
  // Pictures would show thumbnails in place of their icons (ADR-0034).
  await app.openSettings();
  await app.settings.setThumbnails(false);
  await app.settings.save();
  await app.single.goTo("/work/media");
  await app.single.expectTypeIcons(["a-red.png", "guide.pdf", "song.mp3"], ["album.jpg", "data.bin"]);
});

/**
 * The read-only "File types" page on a phone (OQ-11): opened from the settings, it lists each file
 * type with the viewers this device offers for it, the default marked.
 */
test("shows each file type with its viewers on a phone", async ({ page }) => {
  const app = new FdashApp(page);
  const fileTypes = new FileTypesPage(page);
  await app.openSingle();
  await app.openSettings();
  await app.settings.openFileTypes();
  await fileTypes.expectFacts("Document", {
    Plugin: "File types (built in)",
    Viewers: "PDF viewer (default for .pdf)",
  });
  await fileTypes.expectFacts("Text", {
    Viewers: "Text viewer (default for .txt, .md, .nfo, .srt, .csv, .ts); Log viewer (default for .log)",
  });
  await fileTypes.close();
  await app.settings.cancel();
});
