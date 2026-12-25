import { expect, test } from "./fixtures/test.ts";
import { patchSettings, writeViewerFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Viewers on a phone (M5 L5): View and Open with are in More for the one selected file; the viewer
 * fills the screen and Back or its tab's X ends it; "Open with…" is a bottom sheet.
 */
const MORE = "More actions";

async function openTexts(app: FdashApp): Promise<void> {
  writeViewerFiles();
  await app.openSingle();
  await app.single.goTo("/work/texts");
  await app.single.expectFolder("texts");
}

test("views the selected file from More and closes the viewer", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await app.single.longPressRow("hello.txt");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "View");
  await app.viewers.expectOpen("hello.txt", "Text viewer");
  await expect(app.viewers.textOf("hello.txt")).toHaveText("Hello from fdash\nčeština, 日本語\n");
  await app.viewers.close("hello.txt");
  await app.single.expectFolder("texts");
});

test("the viewer page gets fdash's theme and follows a theme change made while it is open", async ({
  page,
  request,
}) => {
  const app = new FdashApp(page);
  await page.emulateMedia({ colorScheme: "light" });
  await openTexts(app);
  await app.single.longPressRow("hello.txt");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "View");
  await app.viewers.expectOpen("hello.txt", "Text viewer");
  const light = await app.viewers.expectThemeFollowed("hello.txt", "Text viewer", "--fd-surface");
  await app.viewers.expectThemeFollowed("hello.txt", "Text viewer", "--fd-font-sans");
  // Another device switches to the dark theme; the open page is recoloured without reopening.
  await patchSettings(request, { theme: "dark" });
  await app.expectColours("dark");
  const dark = await app.viewers.expectThemeFollowed("hello.txt", "Text viewer", "--fd-surface");
  expect(dark).not.toBe(light);
  await app.viewers.close("hello.txt");
});

test("Open with offers both viewers of a log in a sheet and opens the choice", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await app.single.longPressRow("app.log");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "Open with…");
  await app.viewers.expectChoices("app.log", ["Log viewer", "Text viewer", "Download"]);
  await app.viewers.choose("app.log", "Text viewer");
  await app.viewers.expectOpen("app.log", "Text viewer");
  await expect(app.viewers.textOf("app.log")).toContainText("2026-12-21 ready");
  await page.goBack();
  await app.viewers.expectClosed("app.log");
});

test("a tap opens a file in its default viewer; a file no viewer opens gets the sheet with Download", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTexts(app);
  const downloads = app.countDownloads();
  await app.single.tapRow("hello.txt");
  await app.viewers.expectOpen("hello.txt", "Text viewer");
  await page.goBack();
  await app.viewers.expectClosed("hello.txt");
  await app.single.tapRow("data.bin");
  await app.viewers.expectChoices("data.bin", ["Download"]);
  expect(downloads()).toBe(0);
  const file = await app.download(() => app.viewers.download("data.bin"));
  expect(file.suggestedFilename()).toBe("data.bin");
  await expect(app.viewers.openWith("data.bin")).toBeHidden();
});
