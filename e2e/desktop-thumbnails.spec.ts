import { writeMediaFiles } from "./fixtures/media-files.ts";
import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { expectThumbnails, setThumbnails } from "./pages/thumbnails-rows.ts";

/**
 * List thumbnails (ADR-0034, the feature module `thumbnails`): the built-in renditions plugin
 * draws PNG pictures in place of their type icons, files it does not cover and folders keep their
 * icons, and the device setting turns them off.
 */
test("draws thumbnails of pictures, and the type icons with thumbnails off", async ({ page }) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/media");
  await expectThumbnails(app.left, ["a-red.png", "b-wide.png"], ["c-shape.svg", "guide.pdf", "album.jpg"]);

  await app.openSettings();
  await setThumbnails(app.settings, false);
  await app.settings.save();
  await expectThumbnails(app.left, [], ["a-red.png", "b-wide.png", "c-shape.svg"]);
  await app.left.expectTypeIcons(["a-red.png", "b-wide.png"], []);

  // On again: the pictures come back.
  await app.openSettings();
  await setThumbnails(app.settings, true);
  await app.settings.save();
  await expectThumbnails(app.left, ["a-red.png", "b-wide.png"], ["c-shape.svg"]);
});
