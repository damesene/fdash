import { PHOTO_SIZE, writeMediaFiles, writePhotoFiles } from "./fixtures/media-files.ts";
import { patchPluginSettings } from "./fixtures/plugin-settings.ts";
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
  // A phone gets at most the 1024 rendition of a larger image (ADR-0034, 2026-12-23).
  await viewer.expectImage("b-wide.png", 1024, 256);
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

// ADR-0034, viewer use (phones above all): a rendition sized to the screen first, larger ones for zoom.
test("shows a photo's placeholder, then a rendition for the screen, and the original only when zoomed past it", async ({
  page,
}) => {
  writePhotoFiles();
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/photos");
  const viewer = new ImageViewerPage(page);
  const reads = viewer.recordReads();
  const renditions = await app.traffic.holdRequests("/fs/rendition");
  await app.single.longPressRow("p1.png");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "View");
  await renditions.expectHeld();
  await viewer.expectPlaceholder("p1.png");
  await renditions.release();
  // A phone-sized screen gets at most the 1024 rendition (ADR-0034, 2026-12-23), not the original.
  await viewer.expectDrawn("p1.png", 1024, 394);
  await expect.poll(() => reads.renditions()).toEqual(["p1.png", "p2.png"]);

  // Zoom steps through the renditions: a quarter of its size at a pixel ratio of 2 needs 1300
  // pixels, so the 2048 rendition replaces the 1024 one; a third still fits in it.
  await viewer.button("Zoom in").click();
  await expect(viewer.zoom).toHaveText("25 %");
  await viewer.expectDrawn("p1.png", 2048, 788);
  await viewer.button("Zoom in").click();
  await expect(viewer.zoom).toHaveText("33 %");
  await viewer.expectDrawn("p1.png", 2048, 788);
  expect(reads.originals()).toBe(0);

  // Half its size needs more than fdash's largest rendition: the original.
  await viewer.button("Zoom in").click();
  await expect(viewer.zoom).toHaveText("50 %");
  await viewer.expectDrawn("p1.png", PHOTO_SIZE.width, PHOTO_SIZE.height);
  expect(reads.originals()).toBeGreaterThan(0);
});

// ADR-0053: one setting, and the phone may have its own value. ADR-0052: an open page hears a change from elsewhere.
test("an open image follows the phone's own image size, changed on another device", async ({
  page,
  request,
}) => {
  writePhotoFiles();
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/photos");
  await app.single.longPressRow("p1.png");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "View");
  const viewer = new ImageViewerPage(page);
  await viewer.expectDrawn("p1.png", 1024, 394);
  try {
    await patchPluginSettings(request, "image-viewer", { imageSize: "large" }, "phone");
    // The value of every other device does not matter here.
    await patchPluginSettings(request, "image-viewer", { imageSize: "small" });
    await viewer.expectDrawn("p1.png", 2048, 788);
  } finally {
    await patchPluginSettings(request, "image-viewer", { imageSize: null }, "phone");
    await patchPluginSettings(request, "image-viewer", { imageSize: null });
  }
});
