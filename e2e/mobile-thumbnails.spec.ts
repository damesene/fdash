import { writeMediaFiles } from "./fixtures/media-files.ts";
import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { expectThumbnails, setThumbnails } from "./pages/thumbnails-rows.ts";

/** The phone's two-line rows draw the same thumbnails as the desktop (ADR-0034), and the setting turns them off. */
test("draws thumbnails of pictures in the two-line rows", async ({ page }) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/media");
  await expectThumbnails(app.single, ["a-red.png", "b-wide.png"], ["c-shape.svg", "guide.pdf", "album.jpg"]);

  await app.openSettings();
  await setThumbnails(app.settings, false);
  await app.settings.save();
  await expectThumbnails(app.single, [], ["a-red.png", "b-wide.png"]);
});
