import { writeProbeFiles } from "./fixtures/media-files.ts";
import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PropertiesSheet } from "./pages/properties-sheet.ts";

/**
 * The content probe (ADR-0034): the core reads a file's first 8 KiB against the file types'
 * content rules. The list probes rows whose extension is missing or ambiguous; Properties and
 * opening a file probe every file, so a wrong extension is found and the file opens in the viewer
 * of what it really is.
 */
const FILE_MENU = "File actions";

test("types files without an extension or with an ambiguous one by their content", async ({ page }) => {
  writeProbeFiles();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/probe");
  // README is text by its content; the binary file stays generic.
  await app.left.expectTypeIcons(["README", "app.ts", "clip.ts"], ["blob"]);
});

test("Properties says a file's type came from its content, also with a wrong extension", async ({ page }) => {
  writeProbeFiles();
  const app = new FdashApp(page);
  const properties = new PropertiesSheet(page);
  await app.open();
  await app.left.goTo("/work/probe");
  await app.left.cursorTo("photo.txt");
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Properties");
  await properties.expectFacts({ Name: "photo.txt", Type: "Image (by its content)" });
  await properties.close();

  await app.left.cursorTo("blob");
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Properties");
  await properties.expectFacts({ Type: "File" });
  await properties.close();
});

test("opens a file with a wrong extension in the viewer of what it is", async ({ page }) => {
  writeProbeFiles();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/probe");
  await app.left.cursorTo("photo.txt");
  await app.left.list.press("Enter");
  await app.viewers.expectOpen("photo.txt", "Image viewer");
  await app.viewers.close("photo.txt");

  // "Open with…" offers the image viewer, not the text viewer its name suggests.
  await app.left.cursorTo("photo.txt");
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Open with…");
  await app.viewers.expectChoices("photo.txt", ["Image viewer", "Download"]);
});
