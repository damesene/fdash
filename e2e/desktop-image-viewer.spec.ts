import type { Page } from "@playwright/test";
import { PHOTO_SIZE, writeManyImages, writeMediaFiles, writePhotoFiles } from "./fixtures/media-files.ts";
import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { ImageViewerPage } from "./pages/image-viewer.ts";
import { PluginsPage } from "./pages/plugins-page.ts";
import { ViewerPlace } from "./pages/viewer-place.ts";

/**
 * The built-in image viewer with a keyboard and a mouse (M5 L7): F3 shows an image fitted to the
 * window (a small one at its own size), the keys and buttons zoom, and the arrows step through the
 * folder's images in name order, stopping at its ends; the viewer is named after the image shown
 * and the panel's cursor follows it (OQ-12). Escape closes it.
 */
const IMAGES = "3";
const IMAGE_VIEWER = "Image viewer";
const LARGE_SCREENS = "Image size on large screens";
const SMALL_SCREENS = "Image size on small screens";

/** A window so wide that a picture in a panel has the room of a large screen (more than 1024 pixels). */
const WIDE = { width: 2580, height: 900 };

/** Saves the image size the viewer takes where the picture has the room of a small screen. */
async function chooseSmallScreens(page: Page, app: FdashApp, size: string): Promise<void> {
  await app.openSettings();
  await app.settings.openPlugins();
  const plugins = new PluginsPage(page);
  await plugins.openSettings(IMAGE_VIEWER);
  await plugins.chooseSetting(IMAGE_VIEWER, SMALL_SCREENS, size);
  await plugins.saveSettings(IMAGE_VIEWER);
  await plugins.close();
  await app.settings.cancel();
}

// m6-plan item 16: an image that cannot be read now offers Retry, which shows it once it can.
test("an image whose read fails offers Retry and is shown once the server answers again", async ({
  page,
}) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/media");
  const offline = await app.traffic.dropContentReads();
  await app.left.cursorTo("a-red.png");
  await app.left.list.press("F3");
  const viewer = new ImageViewerPage(page);
  await expect(viewer.note).toHaveText("This image could not be read: fdash did not answer.");
  await offline.restore();
  await viewer.button("Retry").click();
  await viewer.expectImage("a-red.png", 320, 200);
  await expect(viewer.note).toBeHidden();
  await expect(viewer.button("Retry")).toBeHidden();
});

// Owner decision 2026-12-25: with two panels Tab switches them, so there the page's keys do what its buttons do.
test("the page's keys work after Tab came back to it, and with one panel Shift+Tab reaches its buttons", async ({
  page,
}) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/media");
  await app.left.cursorTo("a-red.png");
  await app.left.list.press("F3");
  const viewer = new ImageViewerPage(page);
  await viewer.expectImage("a-red.png", 320, 200);
  await app.viewers.pressInPage("a-red.png", IMAGE_VIEWER, "Tab");
  await app.left.expectFocused();
  await app.press("Tab");
  await app.viewers.pressInPage("a-red.png", IMAGE_VIEWER, "1");
  await expect(viewer.zoom).toHaveText("100 %");

  await page.setViewportSize({ width: 420, height: 800 });
  await app.viewers.expectPageFills();
  await app.viewers.pressInPage("a-red.png", IMAGE_VIEWER, "Shift+Tab");
  await expect(viewer.button("Zoom in")).toBeFocused();
});

test("F3 shows an image fitted, steps through the folder's images and zooms", async ({ page }) => {
  writeMediaFiles();
  await page.setViewportSize(WIDE);
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/media");
  await app.left.cursorTo("a-red.png");
  await app.left.list.press("F3");
  await app.viewers.expectOpen("a-red.png", "Image viewer");
  const viewer = new ImageViewerPage(page);
  await viewer.expectOpen();
  await viewer.press("Home");
  await viewer.expectImage("a-red.png", 320, 200);
  // A small image is never enlarged to fit.
  await expect(viewer.zoom).toHaveText("Fit · 100 %");
  await expect(viewer.position).toHaveText(`1 of ${IMAGES} · a-red.png`);
  await expect(viewer.button("Previous image")).toBeDisabled();

  await viewer.press("ArrowRight");
  await viewer.expectImage("b-wide.png", 1600, 400);
  await expect(viewer.position).toHaveText(`2 of ${IMAGES} · b-wide.png`);
  await app.viewers.expectShowing("b-wide.png");
  await expect(viewer.zoom).toHaveText(/^Fit · \d+ %$/);
  expect(await viewer.drawnWidth("b-wide.png")).toBeLessThan(1600);

  // The zoom buttons stay put whether the zoom text says "Fit · n %" or "n %" (owner 2026-12-22).
  const zoomOutAtFit = await viewer.buttonLeft("Zoom out");
  await viewer.press("1");
  await expect(viewer.zoom).toHaveText("100 %");
  expect(await viewer.drawnWidth("b-wide.png")).toBe(1600);
  expect(await viewer.buttonLeft("Zoom out")).toBe(zoomOutAtFit);
  await viewer.button("Zoom in").click();
  await expect(viewer.zoom).toHaveText("150 %");
  expect(await viewer.buttonLeft("Zoom out")).toBe(zoomOutAtFit);
  await viewer.button("Fit to window").click();
  await expect(viewer.zoom).toHaveText(/^Fit · \d+ %$/);
  expect(await viewer.buttonLeft("Zoom out")).toBe(zoomOutAtFit);

  await viewer.button("Next image").click();
  await expect(viewer.position).toHaveText(`3 of ${IMAGES} · c-shape.svg`);
  await app.viewers.expectShowing("c-shape.svg");
  await expect(viewer.image("c-shape.svg")).toBeVisible();
  await expect(viewer.button("Next image")).toBeDisabled();
  await viewer.press("Home");
  await expect(viewer.position).toHaveText(`1 of ${IMAGES} · a-red.png`);
  await app.viewers.expectShowing("a-red.png");
  await viewer.press("ArrowRight");
  await app.viewers.expectShowing("b-wide.png");

  // Closed, the panel's cursor is on the last image shown.
  await viewer.press("Escape");
  await app.viewers.expectClosed("b-wide.png");
  await app.left.expectCursor("b-wide.png");
  await expect(app.left.list).toBeFocused();
});

// The list the image came from is in view beside the viewer (owner decision 2026-12-25).
test("the cursor of the list beside the viewer follows the image shown and scrolls into view", async ({
  page,
}) => {
  writeManyImages();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/many");
  await app.left.cursorTo("100.png");
  await app.left.list.press("F3");
  await app.viewers.expectOpen("100.png", IMAGE_VIEWER);
  const viewer = new ImageViewerPage(page);
  // The page knows its folder's images now.
  await expect(viewer.position).toHaveText("1 of 60 · 100.png");
  await viewer.press("ArrowRight");
  await app.viewers.expectShowing("101.png");
  await app.left.expectCursor("101.png");
  await expect(app.left.row("159.png")).not.toBeInViewport();
  await viewer.press("End");
  await app.viewers.expectShowing("159.png");
  await app.left.expectCursor("159.png");
  await expect(app.left.row("159.png")).toBeInViewport({ ratio: 0.9 });
});

// ADR-0034, viewer use: the placeholder at once, a screen-sized rendition, the original only for zoom.
// The viewer's host has the core make the placeholder and the photo's size, so this holds whether
// or not the list shows thumbnails (it does not wait for them).
test("shows a large image's placeholder, then its rendition, and the original only past its resolution", async ({
  page,
}) => {
  writePhotoFiles();
  await page.setViewportSize(WIDE);
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/photos");
  const viewer = new ImageViewerPage(page);
  const reads = viewer.recordReads();
  const renditions = await app.traffic.holdRequests("/fs/rendition");
  await app.left.cursorTo("p1.png");
  await app.left.list.press("F3");
  await renditions.expectHeld();
  await viewer.expectPlaceholder("p1.png");
  await renditions.release();
  // The rendition: 2048 pixels long, the size fdash makes nearest above the fitted picture (the
  // photo fills the panel, more than 1024 pixels wide).
  await viewer.expectDrawn("p1.png", 2048, 788);
  await expect(viewer.zoom).toHaveText(/^Fit · \d+ %$/);
  // The next image's rendition is fetched ahead; no original is read while the rendition is enough.
  await expect.poll(() => reads.renditions()).toEqual(["p1.png", "p2.png"]);
  await viewer.button("Zoom in").click();
  await expect(viewer.zoom).toHaveText("50 %");
  expect(reads.originals()).toBe(0);

  // Actual size draws more pixels than the rendition has: the original replaces it in the same box.
  await viewer.button("Actual size").click();
  await expect(viewer.zoom).toHaveText("100 %");
  expect(await viewer.drawnWidth("p1.png")).toBe(PHOTO_SIZE.width);
  await viewer.expectDrawn("p1.png", PHOTO_SIZE.width, PHOTO_SIZE.height);
  expect(await viewer.drawnWidth("p1.png")).toBe(PHOTO_SIZE.width);
  expect(reads.originals()).toBeGreaterThan(0);

  // The next image comes from what was fetched ahead; the one after it is fetched now.
  await viewer.button("Next image").click();
  await viewer.expectDrawn("p2.png", 2048, 788);
  await expect.poll(() => reads.renditions()).toEqual(["p1.png", "p2.png", "p3.png"]);
});

// ADR-0034, 2026-12-23: the image viewer's settings choose the rendition's size; Auto by default.
test("the image size setting chooses the rendition the viewer shows", async ({ page }) => {
  writePhotoFiles();
  await page.setViewportSize(WIDE);
  const app = new FdashApp(page);
  await app.open();
  await app.openSettings();
  await app.settings.openPlugins();
  const plugins = new PluginsPage(page);
  await plugins.openSettings(IMAGE_VIEWER);
  await plugins.expectChoice(IMAGE_VIEWER, LARGE_SCREENS, "Auto (match the screen)");
  await plugins.chooseSetting(IMAGE_VIEWER, LARGE_SCREENS, "Medium");
  await plugins.saveSettings(IMAGE_VIEWER);
  await plugins.close();
  await app.settings.cancel();

  await app.left.goTo("/work/photos");
  await app.left.cursorTo("p1.png");
  await app.left.list.press("F3");
  const viewer = new ImageViewerPage(page);
  // Medium is the 1024 rendition, where Auto shows the 2048 one on this window.
  await viewer.expectDrawn("p1.png", 1024, 394);
});

// The page hears of the setting while it is open (`page.onContext`, plugin API 0.6).
test("an image shown already follows a change of the size setting", async ({ page }) => {
  writePhotoFiles();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/photos");
  await app.left.cursorTo("p1.png");
  await app.left.list.press("F3");
  const viewer = new ImageViewerPage(page);
  // In its panel the picture has the room of a small screen, for which Auto takes the 1024 rendition.
  await viewer.expectDrawn("p1.png", 1024, 394);
  await chooseSmallScreens(page, app, "Large (sharper)");
  await viewer.expectDrawn("p1.png", 2048, 788);
  // The server keeps the setting for the tests after this one.
  await chooseSmallScreens(page, app, "Auto (match the screen)");
});

// The scale is of the photo's own size, which the page learns only while it loads it.
test("an image has the same zoom after a reload; the next image starts fitted", async ({ page }) => {
  writePhotoFiles();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/photos");
  await app.left.cursorTo("p1.png");
  await app.left.list.press("F3");
  const viewer = new ImageViewerPage(page);
  await expect(viewer.zoom).toHaveText(/^Fit · \d+ %$/);
  await viewer.button("Actual size").click();
  await viewer.button("Zoom in").click();
  await expect(viewer.zoom).toHaveText("150 %");
  await new ViewerPlace(page).whenKept(/"zoom":1\.5/);
  await app.history.reload();
  await expect(viewer.zoom).toHaveText("150 %");
  expect(await viewer.drawnWidth("p1.png")).toBe(PHOTO_SIZE.width * 1.5);
  await viewer.button("Next image").click();
  await expect(viewer.zoom).toHaveText(/^Fit · \d+ %$/);
  await app.history.reload();
  await expect(viewer.zoom).toHaveText(/^Fit · \d+ %$/);
});
