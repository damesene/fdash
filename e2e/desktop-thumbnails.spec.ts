import { writeMediaFiles, writeProbeFiles } from "./fixtures/media-files.ts";
import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * List thumbnails (ADR-0034): the built-in renditions plugin draws PNG pictures in place of their
 * type icons, files it does not cover and folders keep their icons, and the device setting turns
 * them off. Files whose type only their content tells get it from the core's content probe.
 */
test("draws thumbnails of pictures, and the type icons with thumbnails off", async ({ page }) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/media");
  await app.left.expectThumbnails(["a-red.png", "b-wide.png"], ["c-shape.svg", "guide.pdf", "album.jpg"]);

  await app.openSettings();
  await app.settings.setThumbnails(false);
  await app.settings.save();
  await app.left.expectThumbnails([], ["a-red.png", "b-wide.png", "c-shape.svg"]);
  await app.left.expectTypeIcons(["a-red.png", "b-wide.png"], []);
});

test("types files without an extension by their content", async ({ page }) => {
  writeProbeFiles();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/probe");
  // README is text by its content; the binary file stays generic.
  await app.left.expectTypeIcons(["README", "app.ts", "clip.ts"], ["blob"]);
});
