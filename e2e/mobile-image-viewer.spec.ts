import { writeMediaFiles } from "./fixtures/media-files.ts";
import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { ImageViewerPage } from "./pages/image-viewer.ts";

/**
 * The image viewer on a phone (M5 L7): View in More opens it fitted to the screen; a swipe across
 * the picture steps to the next or previous image, renaming the viewer after it and moving the
 * list's cursor to it (OQ-12), and Back closes it.
 */
const MORE = "More actions";

test("views an image from More, swipes to the next one and back, and Back closes it", async ({ page }) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/media");
  await app.single.longPressRow("b-wide.png");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "View");
  await app.viewers.expectOpen("b-wide.png", "Image viewer");
  const viewer = new ImageViewerPage(page);
  await viewer.expectOpen();
  await viewer.expectImage("b-wide.png", 1600, 400);
  await expect(viewer.position).toHaveText("2 of 3 · b-wide.png");
  // Fitted to the phone's width.
  expect(await viewer.drawnWidth("b-wide.png")).toBeLessThan(500);

  await viewer.swipe("next");
  await expect(viewer.position).toHaveText("3 of 3 · c-shape.svg");
  await app.viewers.expectShowing("c-shape.svg");
  await viewer.swipe("previous");
  await viewer.swipe("previous");
  await viewer.expectImage("a-red.png", 320, 200);
  await expect(viewer.position).toHaveText("1 of 3 · a-red.png");
  await app.viewers.expectShowing("a-red.png");

  await page.goBack();
  await app.viewers.expectClosed("a-red.png");
  await app.single.expectCursor("a-red.png");
});
