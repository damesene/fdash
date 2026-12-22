import { writeMediaFiles } from "./fixtures/media-files.ts";
import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PdfViewerPage } from "./pages/pdf-viewer.ts";

/** The PDF viewer on a phone (M1-17): View in More draws the document fitted to the screen's width. */
const MORE = "More actions";

test("views a PDF from More and Back closes it", async ({ page }) => {
  writeMediaFiles();
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/media");
  await app.single.longPressRow("guide.pdf");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "View");
  await app.viewers.expectOpen("guide.pdf", "PDF viewer");
  const viewer = new PdfViewerPage(page, "guide.pdf");
  await viewer.expectDrawn(1);
  expect(await viewer.hasInk(1)).toBe(true);
  await expect(viewer.position).toHaveText("Page 1 of 2");
  await viewer.button("Next page").click();
  await expect(viewer.position).toHaveText("Page 2 of 2");
  await page.goBack();
  await app.viewers.expectClosed("guide.pdf");
});
