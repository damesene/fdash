import { writeMediaFiles } from "./fixtures/media-files.ts";
import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/** The phone's two-line rows draw the same file type icons from plugins as the desktop (OQ-7). */
test("draws the File types plugin's icons in the two-line rows", async ({ page }) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/media");
  await app.single.expectTypeIcons(["a-red.png", "guide.pdf", "song.mp3"], ["album.jpg", "data.bin"]);
});
