import { writeProbeFiles } from "./fixtures/media-files.ts";
import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PropertiesSheet } from "./pages/properties-sheet.ts";

/** The content probe on a phone (ADR-0034): Properties and a tap use what the file really is. */
test("Properties shows the type by content and a tap opens the right viewer", async ({ page }) => {
  writeProbeFiles();
  const app = new FdashApp(page);
  const properties = new PropertiesSheet(page);
  await app.openSingle();
  await app.single.goTo("/work/probe");
  await app.single.expectTypeIcons(["README", "app.ts"], ["blob"]);
  await app.single.longPressRow("photo.txt");
  await app.single.action("Properties");
  await properties.expectFacts({ Name: "photo.txt", Type: "Image (by its content)" });
  await properties.close();
  await app.single.done();

  await app.single.tapRow("photo.txt");
  await app.viewers.expectOpen("photo.txt", "Image viewer");
  await app.viewers.close("photo.txt");
});
