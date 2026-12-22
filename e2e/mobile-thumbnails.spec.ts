import { writeMediaFiles } from "./fixtures/media-files.ts";
import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/** The phone's two-line rows draw the same thumbnails as the desktop (ADR-0034). */
test("draws thumbnails of pictures in the two-line rows", async ({ page }) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/media");
  await app.single.expectThumbnails(["a-red.png", "b-wide.png"], ["c-shape.svg", "guide.pdf", "album.jpg"]);
});
