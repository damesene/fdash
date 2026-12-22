import { expect, test } from "./fixtures/test.ts";
import { writeViewerFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Viewers on a phone (M5 L5): View and Open with are in More for the one selected file; the viewer
 * fills the screen and Back or Close ends it; "Open with…" is a bottom sheet.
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

test("Open with offers both viewers of a log in a sheet and opens the choice", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await app.single.longPressRow("app.log");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "Open with…");
  await app.viewers.expectChoices("app.log", ["Log viewer", "Text viewer"]);
  await app.viewers.choose("app.log", "Text viewer");
  await app.viewers.expectOpen("app.log", "Text viewer");
  await expect(app.viewers.textOf("app.log")).toContainText("2026-12-21 ready");
  await page.goBack();
  await app.viewers.expectClosed("app.log");
});
