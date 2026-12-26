import { patchPluginSettings } from "./fixtures/plugin-settings.ts";
import { expect, test } from "./fixtures/test.ts";
import { writeScreensFile } from "./fixtures/work-root.ts";
import { AccessibilityScan } from "./pages/accessibility-scan.ts";
import { DescribedScreen } from "./pages/described-screen.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PluginsPage } from "./pages/plugins-page.ts";
import { SettingsValues } from "./pages/settings-values.ts";

const PLUGIN = "Sample screens";

/** Screens that a plugin describes and fdash draws (ADR-0050), with a real plugin process behind them. */
const TRACKS = "Tracks";
/** So wide that the details stand beside the list in half of the window. */
test.use({ viewport: { width: 2400, height: 900 } });

test.beforeEach(() => writeScreensFile());

test("what is typed and saved is there when the screen is opened again", async ({ page }) => {
  const app = new FdashApp(page);
  const greeting = new DescribedScreen(page, "Greeting");
  await app.open();
  await greeting.openFromList(app);
  await greeting.field("Your name").fill("Ada");
  await greeting.button("Save").click();
  await expect(greeting.button("Save")).toBeEnabled();
  await page.reload();
  await expect(greeting.field("Your name")).toHaveValue("Ada");
});

test("cells are edited with keys, and one step is taken back", async ({ page }) => {
  const app = new FdashApp(page);
  const library = new DescribedScreen(page, "Library");
  await app.open();
  await library.openFromList(app);
  await library.cell(TRACKS, "Track 0").click();
  await library.press(TRACKS, "Enter");
  await library.editor(TRACKS, "Title").fill("First");
  await library.editor(TRACKS, "Title").press("Enter");
  await library.expectText("1 changed, 0 ticked");
  await expect(library.cell(TRACKS, "First")).toBeVisible();
  // The cursor went down.
  await expect(library.details("Track 1")).toBeVisible();
  await library.press(TRACKS, "Control+z");
  await library.expectText("0 changed, 0 ticked");
  await expect(library.cell(TRACKS, "Track 0")).toBeVisible();
});

test("what was typed belongs to its row, however fast one goes on", async ({ page }) => {
  const app = new FdashApp(page);
  const library = new DescribedScreen(page, "Library");
  await app.open();
  await library.openFromList(app);
  await library.cell(TRACKS, "Track 0").click();
  await library.typeInDetails("Track 0", "Artist", "Typed for the first");
  await library.press(TRACKS, "ArrowDown", "ArrowDown", "ArrowUp");
  await expect(library.details("Track 1")).toBeVisible();
  await library.expectText("1 changed, 0 ticked");
  await expect(library.row(TRACKS, "Track 0")).toContainText("Typed for the first");
  await library.expectInDetails("Track 1", "Artist", "Artist 0");
});

test("a refused value stays in its cell with the reason", async ({ page }) => {
  const app = new FdashApp(page);
  const library = new DescribedScreen(page, "Library");
  await app.open();
  await library.openFromList(app);
  await library.cell(TRACKS, "Track 0").click();
  await library.press(TRACKS, "F2");
  await library.editor(TRACKS, "Title").fill("bad");
  await library.editor(TRACKS, "Title").press("Enter");
  await library.expectProblem(TRACKS, "Not this one.");
  // The cursor went down; back on the cell the reason stands below the table.
  await library.press(TRACKS, "ArrowUp");
  await library.expectText("Title: Not this one.");
  await library.expectText("0 changed, 0 ticked");
});

test("rows are selected with Shift, filled together, and Escape lets them go", async ({ page }) => {
  const app = new FdashApp(page);
  const library = new DescribedScreen(page, "Library");
  await app.open();
  await library.openFromList(app);
  await library.cell(TRACKS, "Track 0").click();
  await library.press(TRACKS, "Shift+ArrowDown", "Shift+ArrowDown", "Shift+ArrowDown");
  await library.expectText("0 changed, 4 ticked");
  await library.typeInDetails("4 tracks", "Artist", "Somebody");
  await library.expectText("4 changed, 4 ticked");
  await library.press(TRACKS, "Escape");
  await library.expectText("4 changed, 0 ticked");
});

test("the last of 10,000 rows is one key away", async ({ page }) => {
  const app = new FdashApp(page);
  const library = new DescribedScreen(page, "Library");
  await app.open();
  await library.openFromList(app);
  await library.press(TRACKS, "Control+End");
  await expect(library.cell(TRACKS, "Track 9999")).toBeVisible();
});

test("a screen comes back at its step after the page was loaded again", async ({ page }) => {
  const app = new FdashApp(page);
  const importer = new DescribedScreen(page, "Importer");
  await app.open();
  await importer.openFromList(app);
  await importer.field("Address").fill("somewhere");
  await importer.button("Next").click();
  await importer.expectText("3 albums were found.");
  await importer.expectSaved('"step":"check"');
  await page.reload();
  await importer.expectText("3 albums were found.");
  await importer.button("Back").click();
  await expect(importer.field("Address")).toHaveValue("somewhere");
});

test("the border to the details stays where it was put", async ({ page }) => {
  const app = new FdashApp(page);
  const library = new DescribedScreen(page, "Library");
  await app.open();
  await library.openFromList(app);
  await library.cell(TRACKS, "Track 0").click();
  await library.expectBorder("67");
  await library.dragBorder(-120);
  const moved = (await library.border.getAttribute("aria-valuenow")) ?? "";
  expect(Number(moved)).toBeLessThan(67);
  await page.reload();
  await library.expectBorder(moved);
  await library.border.press("ArrowRight");
  await library.expectBorder(String(Number(moved) + 5));
  await library.border.dblclick();
  await library.expectBorder("67");
});

test("it leads to the settings of its plugin and follows what is changed there", async ({
  page,
  request,
}) => {
  const app = new FdashApp(page);
  const plugins = new PluginsPage(page);
  const values = new SettingsValues(app.settings, "click");
  const covers = new DescribedScreen(page, "Covers");
  await app.open();
  await covers.openFromList(app);
  await covers.expectText("The covers are small.");
  await covers.button("Settings").click();
  await expect(plugins.settingsOf(PLUGIN)).toBeVisible();
  // What phones have is not what this screen gets.
  await values.showFor("Phone");
  await plugins.chooseSetting(PLUGIN, "Size of covers", "Large");
  await app.settings.expectSaved();
  await app.settings.close();
  await covers.expectText("The covers are small.");
  await covers.button("Settings").click();
  await values.showFor("Everywhere");
  await plugins.chooseSetting(PLUGIN, "Size of covers", "Large");
  await app.settings.expectSaved();
  await app.settings.close();
  await covers.expectText("The covers are large.");
  // As from another device.
  await patchPluginSettings(request, "sample-screens", { size: null });
  await covers.expectText("The covers are small.");
});

test("the digits choose cards", async ({ page }) => {
  const app = new FdashApp(page);
  const duplicates = new DescribedScreen(page, "Duplicates");
  await app.open();
  await duplicates.openFromList(app);
  await duplicates.chooseRare("Look again");
  await duplicates.expectText("0 of 24 chosen");
  await duplicates.press("Files with copies", "ArrowDown");
  await expect(duplicates.details("3 copies, 2.1 MB")).toBeVisible();
  await duplicates.press("Files with copies", "2");
  await duplicates.expectText("1 of 24 chosen");
});

test("it has no accessibility violations", async ({ page }, info) => {
  const app = new FdashApp(page);
  const library = new DescribedScreen(page, "Library");
  const scan = new AccessibilityScan(page, info);
  await app.open();
  await library.openFromList(app);
  await library.cell(TRACKS, "Track 0").click();
  await expect(library.details("Track 0")).toBeVisible();
  await scan.expectNoViolations("a table with details");
  await library.press(TRACKS, "F2");
  await scan.expectNoViolations("an edited cell");
});
