import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/test.ts";
import { writeScreensFile } from "./fixtures/work-root.ts";
import { CoreTraffic } from "./pages/core-traffic.ts";
import { DescribedScreen } from "./pages/described-screen.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Typing in a described screen whose plugin is far away: no field refuses a letter, and what was typed is stored in the
 * record it was typed for (docs/architecture/described-screens-notation.md "Who owns a typed text").
 */
const TRACKS = "Tracks";
const TEXTS = { Artist: "Somebody", Genre: "Jazz", Year: "1959" };
const WAYS_TO_FILL = {
  "one after the other": async (library: DescribedScreen) => {
    for (const [field, text] of Object.entries(TEXTS)) await library.field(field).fill(text);
  },
  "with Tab": (library: DescribedScreen) => library.typeWithTab("Artist", Object.values(TEXTS)),
  "at once": (library: DescribedScreen) => library.fillAtOnce(TEXTS),
};
const messagesOf = (screen: string) => `/plugins/sample-screens/screens/sample-screens.${screen}/messages`;
const MESSAGES = messagesOf("library");

/** Whether the plugin hears of everything at once, or only when all of it was typed. */
const HEARS = {
  "at once": async (_page: Page, _screen: string, type: () => Promise<void>) => type(),
  "after the typing": async (page: Page, screen: string, type: () => Promise<void>) => {
    const held = await new CoreTraffic(page).holdRequests(messagesOf(screen));
    await type();
    await held.expectHeld();
    await held.release();
  },
};
test.use({ viewport: { width: 2400, height: 900 } });

test.beforeEach(() => writeScreensFile());

for (const [when, hears] of Object.entries(HEARS)) {
  test.describe(`with a plugin that hears of it ${when}`, () => {
    test("a search takes every letter", async ({ page }) => {
      const app = new FdashApp(page);
      const library = new DescribedScreen(page, "Library");
      await app.open();
      await library.openFromList(app);
      await library.cell(TRACKS, "Track 0").click();
      await expect(library.details("Track 0")).toBeVisible();
      await hears(page, "library", () => library.field("Search").pressSequentially("track 9999"));
      await expect(library.field("Search")).toHaveValue("track 9999");
      await expect(library.cell(TRACKS, "Track 9999")).toBeVisible();
      await expect(library.cell(TRACKS, "Track 0")).toBeHidden();
      await expect(library.field("Search")).toHaveValue("track 9999");
    });

    test("a title typed right after moving some rows is that of the last one", async ({ page }) => {
      const app = new FdashApp(page);
      const library = new DescribedScreen(page, "Library");
      await app.open();
      await library.openFromList(app);
      await library.cell(TRACKS, "Track 0").click();
      await expect(library.details("Track 0")).toBeVisible();
      await hears(page, "library", async () => {
        await library.press(TRACKS, "ArrowDown", "ArrowDown", "ArrowDown");
        await library.typeOver("Title", "Great song");
      });
      await expect(library.details("Great song")).toBeVisible();
      await library.expectInDetails("Great song", "Title", "Great song");
      await library.expectText("1 changed, 1 ticked");
      await expect(library.cell(TRACKS, "Track 3")).toBeHidden();
      await expect(library.cell(TRACKS, "Track 0")).toBeVisible();
    });

    for (const [how, fill] of Object.entries(WAYS_TO_FILL))
      test(`fields filled ${how} right after rows were selected are all stored`, async ({ page }) => {
        const app = new FdashApp(page);
        const library = new DescribedScreen(page, "Library");
        await app.open();
        await library.openFromList(app);
        await library.cell(TRACKS, "Track 0").click();
        await expect(library.details("Track 0")).toBeVisible();
        await hears(page, "library", async () => {
          await library.press(TRACKS, "Shift+ArrowDown", "Shift+ArrowDown", "Shift+ArrowDown");
          // The details may still be those of the first track.
          await fill(library);
        });
        await library.expectText("4 changed, 4 ticked");
        for (const [field, text] of Object.entries(TEXTS))
          await library.expectInDetails("4 tracks", field, text);
        await library.press(TRACKS, "Escape", "ArrowUp");
        await expect(library.details("Track 2")).toBeVisible();
        for (const [field, text] of Object.entries(TEXTS))
          await library.expectInDetails("Track 2", field, text);
      });

    test("what is undone before the next row shows leaves that row as it is", async ({ page }) => {
      const app = new FdashApp(page);
      const library = new DescribedScreen(page, "Library");
      await app.open();
      await library.openFromList(app);
      await library.cell(TRACKS, "Track 0").click();
      await expect(library.details("Track 0")).toBeVisible();
      await hears(page, "library", async () => {
        await library.press(TRACKS, "ArrowDown");
        await library.typeOver("Title", "x");
        await page.keyboard.press("ControlOrMeta+z");
      });
      await expect(library.details("Track 1")).toBeVisible();
      await expect(library.field("Title")).toHaveValue("Track 1");
      await expect(library.cell(TRACKS, "Track 1")).toBeVisible();
    });

    test("the last letters are stored when the tab is closed", async ({ page }) => {
      const app = new FdashApp(page);
      const notes = new DescribedScreen(page, "Notes");
      await app.open();
      await notes.openFromList(app);
      await hears(page, "notes", async () => {
        await notes.typeOver("Notes", `Closed, heard ${when}`);
        await notes.closeTab();
      });
      // The closed tab still waits for its answer, and one that is opened before that shows the text as it was.
      await expect(async () => {
        await notes.openFromList(app);
        await expect(notes.field("Notes")).toHaveValue(`Closed, heard ${when}`, { timeout: 1_000 });
      }).toPass();
    });
  });
}

for (const latency of [0, 400])
  test(`the last letters are stored when the page is loaded again, with ${latency} ms on the way`, async ({
    page,
  }) => {
    const app = new FdashApp(page);
    const notes = new DescribedScreen(page, "Notes");
    await app.open();
    await notes.openFromList(app);
    await page.reload();
    await new CoreTraffic(page).slowDown(latency);
    await notes.typeOver("Notes", `Loaded after ${latency}`);
    await expect(async () => {
      await page.reload();
      await expect(notes.field("Notes")).toHaveValue(`Loaded after ${latency}`, { timeout: 1_000 });
    }).toPass();
  });

test("an undo after the next row showed gives that row its own text back", async ({ page }) => {
  const app = new FdashApp(page);
  const library = new DescribedScreen(page, "Library");
  await app.open();
  await library.openFromList(app);
  await library.cell(TRACKS, "Track 0").click();
  await expect(library.details("Track 0")).toBeVisible();
  const held = await new CoreTraffic(page).holdRequests(MESSAGES);
  await library.press(TRACKS, "ArrowDown");
  await library.typeOver("Title", "x");
  await held.release();
  await expect(library.details("x")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await library.expectInDetails("Track 1", "Title", "Track 1");
  await page.keyboard.press("ControlOrMeta+z");
  await library.expectInDetails("Track 1", "Title", "Track 1");
  await library.expectText("1 changed, 1 ticked");
  await expect(library.cell(TRACKS, "Track 0")).toBeVisible();
});

test("an undo never brings the text of another row into a field with the same text", async ({ page }) => {
  const app = new FdashApp(page);
  const library = new DescribedScreen(page, "Library");
  await app.open();
  await library.openFromList(app);
  for (const [row, changed] of [
    ["Track 0", "1 changed"],
    ["Track 1", "2 changed"],
  ] as const) {
    await library.cell(TRACKS, row).click();
    await expect(library.details(row)).toBeVisible();
    await library.typeOver("Genre", "Same");
    await library.expectText(`${changed}, 1 ticked`);
  }
  await library.press(TRACKS, "ArrowUp");
  await expect(library.details("Track 0")).toBeVisible();
  await library.field("Genre").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await library.expectInDetails("Track 0", "Genre", "Same");
  // What is typed for the row itself is undone as ever.
  await library.typeOver("Genre", "Jazz");
  await library.expectInDetails("Track 0", "Genre", "Jazz");
  await page.keyboard.press("ControlOrMeta+z");
  await library.expectInDetails("Track 0", "Genre", "Same");
});

test("what is typed while nothing reaches the plugin arrives later, in its rows", async ({ page }) => {
  const app = new FdashApp(page);
  const library = new DescribedScreen(page, "Library");
  await app.open();
  await library.openFromList(app);
  await library.cell(TRACKS, "Track 0").click();
  await expect(library.details("Track 0")).toBeVisible();
  const held = await new CoreTraffic(page).holdRequests(MESSAGES);
  await library.typeInDetails("Track 0", "Genre", "Jazz");
  await library.press(TRACKS, "ArrowDown");
  await library.field("Genre").fill("Blues");
  await library.press(TRACKS, "ArrowDown");
  await library.field("Genre").fill("Folk");
  await expect(library.field("Genre")).toHaveValue("Folk");
  await held.expectHeld();
  await held.release();
  await library.expectText("3 changed, 1 ticked");
  await library.expectInDetails("Track 2", "Genre", "Folk");
  await library.press(TRACKS, "ArrowUp");
  await library.expectInDetails("Track 1", "Genre", "Blues");
  await library.press(TRACKS, "ArrowUp");
  await library.expectInDetails("Track 0", "Genre", "Jazz");
});
