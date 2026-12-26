import { expect, test } from "./fixtures/test.ts";
import { writeScreensFile } from "./fixtures/work-root.ts";
import { AccessibilityScan } from "./pages/accessibility-scan.ts";
import { DescribedScreen } from "./pages/described-screen.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/** The same screens on a phone: the details cover the list, and nothing is wider than the screen. */
test("a tap opens the details over the list, and Back gives the list again", async ({ page }, info) => {
  writeScreensFile();
  const app = new FdashApp(page);
  const library = new DescribedScreen(page, "Library");
  const scan = new AccessibilityScan(page, info);
  await app.openSingle();
  await library.openOnPhone(app);
  await scan.expectNoViolations("the list on a phone");
  await library.tapRow("Tracks", "Track 0");
  await expect(library.details("Track 0")).toBeVisible();
  await library.typeInDetails("Track 0", "Title", "First");
  await expect(library.details("First")).toBeVisible();
  await scan.expectNoViolations("the details on a phone");
  await library.goBackFrom("First");
  await expect(library.details("First")).toBeHidden();
  await library.expectText("1 changed, 0 ticked");
});

test("the field over a cell stands alone, without the second line of its row", async ({ page }) => {
  writeScreensFile();
  const app = new FdashApp(page);
  const library = new DescribedScreen(page, "Library");
  await app.openSingle();
  await library.openOnPhone(app);
  await library.tapRow("Tracks", "Track 0");
  await library.goBackFrom("Track 0");
  await expect(library.below("Tracks", "Track 0", "Artist 0")).toBeVisible();
  await library.press("Tracks", "F2");
  await expect(library.editor("Tracks", "Title")).toBeFocused();
  await expect(library.below("Tracks", "Track 0", "Artist 0")).toBeHidden();
  await library.editor("Tracks", "Title").press("Escape");
  await expect(library.below("Tracks", "Track 0", "Artist 0")).toBeVisible();
});
