import { writeMediaFiles, writeMixedPdf } from "./fixtures/media-files.ts";
import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PdfViewerPage } from "./pages/pdf-viewer.ts";
import { ViewerPlace } from "./pages/viewer-place.ts";

/**
 * The built-in PDF viewer (M1-17): F3 on a PDF draws its pages with pdf.js inside the sandboxed
 * page (headless Chromium has no PDF viewer of its own, so this is what users get everywhere), with
 * the page count, page steps and zoom.
 */
test("F3 draws a PDF's pages, steps through them and zooms", async ({ page }) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/media");
  await app.left.cursorTo("guide.pdf");
  await app.left.list.press("F3");
  await app.viewers.expectOpen("guide.pdf", "PDF viewer");
  const viewer = new PdfViewerPage(page, "guide.pdf");
  await viewer.expectDrawn(1);
  expect(await viewer.hasInk(1)).toBe(true);
  await expect(viewer.position).toHaveText("Page 1 of 2");
  await expect(viewer.zoom).toHaveText(/^Fit · \d+ %$/);
  await expect(viewer.button("Previous page")).toBeDisabled();

  await viewer.button("Next page").click();
  await viewer.expectDrawn(2);
  await expect(viewer.position).toHaveText("Page 2 of 2");
  await expect(viewer.button("Next page")).toBeDisabled();
  await viewer.press("Home");
  await expect(viewer.position).toHaveText("Page 1 of 2");

  await viewer.button("Zoom out").click();
  await expect(viewer.zoom).toHaveText(/^\d+ %$/);
  await viewer.expectDrawn(1);
  await viewer.button("Fit to width").click();
  await expect(viewer.zoom).toHaveText(/^Fit · \d+ %$/);

  await viewer.press("Escape");
  await app.viewers.expectClosed("guide.pdf");
  await app.left.expectCursor("guide.pdf");
});

// m6-plan item 16: a document that cannot be read now offers Retry, which draws it once it can.
test("a PDF whose read fails offers Retry and is drawn once the server answers again", async ({ page }) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/media");
  const offline = await app.traffic.dropContentReads();
  await app.left.cursorTo("guide.pdf");
  await app.left.list.press("F3");
  const viewer = new PdfViewerPage(page, "guide.pdf");
  await expect(viewer.note).toHaveText("This document could not be read: fdash did not answer.");
  await offline.restore();
  await viewer.button("Retry").click();
  await viewer.expectDrawn(1);
  await expect(viewer.position).toHaveText("Page 1 of 2");
  await expect(viewer.note).toBeHidden();
});

// m6 item 18 (A1): the SDK's file URL rule; the PDF viewer never asked for a new URL before.
test("a PDF whose content URL has expired is drawn with a new one, without Retry", async ({ page }) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/media");
  const contentUrl = await app.traffic.expireContentUrlOnce();
  await app.left.cursorTo("guide.pdf");
  await app.left.list.press("F3");
  const viewer = new PdfViewerPage(page, "guide.pdf");
  await viewer.expectDrawn(1);
  expect(contentUrl.expired()).toBe(true);
  await expect(viewer.position).toHaveText("Page 1 of 2");
  await expect(viewer.note).toBeHidden();
  await viewer.button("Next page").click();
  await viewer.expectDrawn(2);
});

test("a PDF is at the same page and zoom after a reload", async ({ page }) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/media");
  await app.left.cursorTo("guide.pdf");
  await app.left.list.press("F3");
  const viewer = new PdfViewerPage(page, "guide.pdf");
  await viewer.expectDrawn(1);
  await viewer.button("Zoom in").click();
  const zoom = (await viewer.zoom.textContent()) ?? "";
  await viewer.button("Next page").click();
  await expect(viewer.position).toHaveText("Page 2 of 2");
  await new ViewerPlace(page).whenKept(/"page":1\b/);
  await app.history.reload();
  await viewer.expectDrawn(2);
  await expect(viewer.position).toHaveText("Page 2 of 2");
  await expect(viewer.zoom).toHaveText(zoom);
});

// The viewer takes every page for as high as the first until it is drawn, so the pages above grow.
test("a PDF of pages that differ in height is at the same page after a reload", async ({ page }) => {
  writeMixedPdf();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/mixed");
  await app.left.cursorTo("mixed.pdf");
  await app.left.list.press("F3");
  const viewer = new PdfViewerPage(page, "mixed.pdf");
  await viewer.expectDrawn(1);
  for (let number = 2; number <= 7; number += 1) {
    await viewer.button("Next page").click();
    await viewer.expectDrawn(number);
    await expect(viewer.position).toHaveText(`Page ${String(number)} of 10`);
  }
  const place = new ViewerPlace(page);
  await place.whenKept(/"page":6\b/);
  await app.history.reload();
  for (const number of [6, 7, 8]) await viewer.expectDrawn(number);
  await expect(viewer.position).toHaveText("Page 7 of 10");
  await place.whenKept(/"page":6\b/);
});
