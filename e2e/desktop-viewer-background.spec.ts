import type { Page } from "@playwright/test";
import { writeMediaFiles } from "./fixtures/media-files.ts";
import { expect, test } from "./fixtures/test.ts";
import { patchSettings, writeViewerFiles } from "./fixtures/work-root.ts";
import { DetachedWindow } from "./pages/detached-window.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { ImageViewerPage } from "./pages/image-viewer.ts";
import { Painted } from "./pages/painted.ts";
import { PdfViewerPage } from "./pages/pdf-viewer.ts";

/**
 * Opening a viewer does not flash: its panel keeps one background, that of the lists, from the empty
 * frame to the content. Seen in the dark theme, where the colours of fdash's surfaces differ.
 */
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
});

const VIEWERS = [
  {
    file: "hello.txt",
    folder: "texts",
    viewer: "Text viewer",
    shown: (_page: Page, app: FdashApp) =>
      expect(app.viewers.textOf("hello.txt")).toContainText("Hello from fdash"),
  },
  {
    file: "a-red.png",
    folder: "media",
    viewer: "Image viewer",
    shown: (page: Page) => new ImageViewerPage(page).expectImage("a-red.png", 320, 200),
  },
  {
    file: "guide.pdf",
    folder: "media",
    viewer: "PDF viewer",
    shown: (page: Page) => new PdfViewerPage(page, "guide.pdf").expectDrawn(1),
  },
] as const;

for (const { file, folder, viewer, shown } of VIEWERS) {
  test(`the ${viewer} has the background of the lists while its page loads and after`, async ({ page }) => {
    writeViewerFiles();
    writeMediaFiles();
    const app = new FdashApp(page);
    const painted = new Painted(page);
    await app.open();
    await app.left.goTo(`/work/${folder}`);
    await app.left.expectFolder(folder);
    const pages = await painted.holdPages();
    await app.left.cursorTo(file);
    await app.left.list.press("F3");
    await app.viewers.expectOpen(file, viewer);
    await pages.expectHeld();
    await painted.expectSameBackground(app.viewers.shownFrameElement, app.left.list);
    await pages.release();
    await shown(page, app);
    await painted.expectSameBackground(app.viewers.shownFrameElement, app.left.list);
  });
}

// The settings, which name the theme, come from the core only after the page's first paint.
test("a page starts in the theme shown last on this device, before the settings are here", async ({
  page,
  request,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await patchSettings(request, { theme: "dark" });
  const app = new FdashApp(page);
  await app.open();
  await app.expectTheme("dark");
  const settings = await app.traffic.holdRequests("/me/settings");
  await page.reload();
  await settings.expectHeld();
  await app.expectColours("dark");
  await settings.release();
  await app.expectTheme("dark");

  // Following the system again, it starts in the system's.
  await patchSettings(request, { theme: "system" });
  await app.expectTheme("system");
  await app.expectColours("light");
});

test("the browser paints a page of fdash only once its theme is known", async ({ request }) => {
  for (const path of ["/index.html", "/window.html"]) {
    const html = await (await request.get(path)).text();
    expect(html, path).toContain('<script type="module" blocking="render"');
  }
});

test.describe("a window of its own", () => {
  // The app's window looks at times whether the other one is still there.
  test.use({ realClock: true });

  test("starts in the chosen theme too", async ({ page, request }) => {
    writeViewerFiles();
    await page.emulateMedia({ colorScheme: "light" });
    await patchSettings(request, { theme: "dark" });
    const app = new FdashApp(page);
    await app.open();
    await app.expectTheme("dark");
    await app.left.goTo("/work/texts");
    await app.left.cursorTo("hello.txt");
    await app.left.list.press("F3");
    await app.viewers.expectOpen("hello.txt", "Text viewer");
    const window = await DetachedWindow.open(app, page, "hello.txt");
    await window.viewers.expectOpen("hello.txt", "Text viewer");
    await window.page.emulateMedia({ colorScheme: "light" });
    const inWindow = new FdashApp(window.page);
    const settings = await inWindow.traffic.holdRequests("/me/settings");
    await window.page.reload();
    await settings.expectHeld();
    await inWindow.expectColours("dark");
    await settings.release();
    await window.viewers.expectOpen("hello.txt", "Text viewer");
  });
});
