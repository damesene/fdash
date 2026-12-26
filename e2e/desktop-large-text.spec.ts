import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/test.ts";
import {
  HUGE_LINE_BYTES,
  HUGE_LINES,
  hugeLine,
  writeHugeText,
  writeText,
  writeWideText,
} from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { LargeText } from "./pages/large-text.ts";
import { ViewerPlace } from "./pages/viewer-place.ts";

/** A text file the viewer does not load whole: any place of it is a moment away, and its bar stands for all of it. */
const HUGE = "huge.txt";

test.beforeEach(() => writeHugeText());

async function view(app: FdashApp, page: Page, file = HUGE): Promise<LargeText> {
  await app.open();
  await app.left.goTo("/work/texts");
  await app.left.expectFolder("texts");
  await app.left.cursorTo(file);
  await app.left.list.press("F3");
  await app.viewers.expectOpen(file, "Text viewer");
  return new LargeText(page, file);
}

test("End, Home and the bar go anywhere in a large file with little of it loaded", async ({ page }) => {
  const app = new FdashApp(page);
  const text = await view(app, page);
  await text.expectFirstLine(1);
  await text.expectPosition(0);
  await expect(app.viewers.statusOf(HUGE)).toHaveText("3.9 MiB · UTF-8");

  await app.viewers.pressInPage(HUGE, "Text viewer", "End");
  await text.expectLastRow(hugeLine(HUGE_LINES));
  await text.expectPosition(100);

  await app.viewers.pressInPage(HUGE, "Text viewer", "Control+Home");
  await text.expectFirstLine(1);

  await text.dragBar(0.4, { steps: 20 });
  await text.expectPosition(35, 45);
  await text.expectFirstLineIn(0.35 * HUGE_LINES, 0.45 * HUGE_LINES);
  await text.drop();
  // It stays at the text it shows.
  const line = await text.firstLine();
  await text.expectPosition(
    Math.floor((line / HUGE_LINES) * 100) - 1,
    Math.ceil((line / HUGE_LINES) * 100) + 1,
  );
  expect(await text.loadedCharacters()).toBeLessThan(512 * 1024);

  await text.pressUnderThumb();
  await expect.poll(() => text.firstLine()).toBeGreaterThan(line);
  expect(await text.firstLine()).toBeLessThan(line + 100);
});

test("the text goes on without a gap as it is scrolled", async ({ page }) => {
  const app = new FdashApp(page);
  const text = await view(app, page);
  await text.expectFirstLine(1);
  let line = 1;
  for (let step = 0; step < 60; step += 1) {
    await app.mouse.wheelOver(text.text, 1500);
    await expect.poll(() => text.firstLine()).toBeGreaterThan(line);
    line = await text.firstLine();
  }
  expect(line).toBeGreaterThan(4000);
  expect(await text.loadedCharacters()).toBeLessThan(512 * 1024);
  for (let step = 0; step < 60; step += 1) await app.mouse.wheelOver(text.text, -1500);
  await text.expectFirstLine(1);
});

test("a reload shows the place in a large file without reading what lies before it", async ({ page }) => {
  const app = new FdashApp(page);
  const place = new ViewerPlace(page);
  const text = await view(app, page);
  await text.dragBar(0.6);
  await text.drop();
  await text.expectFirstLineIn(0.5 * HUGE_LINES, 0.75 * HUGE_LINES);
  const line = await text.firstLine();
  await place.whenKept(new RegExp(`"byte":${String((line - 1) * HUGE_LINE_BYTES)}\\b`));
  const ranges = text.recordRanges();
  await app.history.reload();
  await text.expectFirstLine(line);
  // The beginning tells the encoding.
  expect(ranges).toContainEqual({ from: 0, to: 8191 });
  const near = line * HUGE_LINE_BYTES - 1024 * 1024;
  expect(ranges.every(({ from }) => from === 0 || from > near)).toBe(true);
});

test("select all of a large file says that it is only the loaded part", async ({ page }) => {
  const app = new FdashApp(page);
  const text = await view(app, page);
  await text.expectFirstLine(1);
  await app.viewers.pressInPage(HUGE, "Text viewer", "Control+a");
  await expect(text.selected).toHaveText(
    /^Only the loaded part is selected: [\d.]+ KiB of 3\.9 MiB\. Download the file to get all of it\.$/,
  );
  const note = await text.selected.textContent();
  const first = await text.copied();
  expect(first.startsWith(`${hugeLine(1)}\n${hugeLine(2)}\n`)).toBe(true);
  await expect(text.selected).toHaveText(/^Copied [\d.]+ KiB, not the whole file$/);

  // What is loaded by scrolling is not selected.
  for (let step = 0; step < 10; step += 1) await app.mouse.wheelOver(text.text, 1500);
  expect(await text.copied()).toBe(first);
  expect(note).toContain(`${(first.length / 1024).toFixed(1).replace(/\.0$/, "")} KiB of`);

  await app.viewers.pressInPage(HUGE, "Text viewer", "End");
  await text.expectLastRow(hugeLine(HUGE_LINES));
  await expect(text.selected).toHaveText("");
});

const WIDE = "wide.txt";

test("word wrap is switched in the viewer, keeps the place and holds in every viewer", async ({
  page,
  context,
}) => {
  writeWideText();
  const app = new FdashApp(page);
  const text = await view(app, page, WIDE);
  await text.expectPressed("Wrap", true);
  await expect(text.lowerBar).toBeHidden();
  await text.dragBar(0.5);
  await text.drop();
  await text.expectPosition(45, 55);
  const line = await text.firstLine();

  const other = await context.newPage();
  const second = await view(new FdashApp(other), other, WIDE);
  await second.expectPressed("Wrap", true);

  await app.viewers.pressInPage(WIDE, "Text viewer", "Alt+z");
  await text.expectPressed("Wrap", false);
  await expect(text.lowerBar).toBeVisible();
  await text.expectFirstLine(line);
  await second.expectPressed("Wrap", false);
  await expect(second.lowerBar).toBeVisible();

  // Pressed on the bar beside its thumb, the text goes sideways only.
  await text.pressLowerBarEnd();
  await expect(text.lowerBar).not.toHaveAttribute("aria-valuenow", "0");

  await second.button("Wrap").click();
  await text.expectPressed("Wrap", true);
  await text.expectFirstLine(line);
  await expect(text.lowerBar).toBeHidden();
});

test("Follow keeps the end of a growing file in view, pauses for the reader and starts anew with a new file", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const text = await view(app, page);
  await text.expectFirstLine(1);
  await app.stopTime();
  await text.button("Follow").click();
  await app.passTime(50);
  await text.expectLastRow(hugeLine(HUGE_LINES));

  let last = HUGE_LINES;
  const grow = (lines: number) => {
    const added = Array.from({ length: lines }, (_, index) => `${hugeLine(last + index + 1)}\n`);
    writeText(HUGE, added.join(""), "append");
    last += lines;
  };
  for (const lines of [1, 3, 5000, 1]) {
    grow(lines);
    await expect(async () => {
      await app.passTime(1000);
      expect(await text.lastRow()).toBe(hugeLine(last));
    }).toPass();
  }

  await app.mouse.wheelOver(text.text, -3000);
  await expect.poll(() => text.lastRow()).not.toBe(hugeLine(last));
  await app.passTime(1000);
  const line = await text.firstLine();
  grow(10);
  const ranges = text.recordRanges();
  await app.passTime(5000);
  expect(await text.firstLine()).toBe(line);
  expect(ranges).toEqual([]);
  await text.expectPressed("Follow", true);

  // End goes on with it.
  await app.viewers.pressInPage(HUGE, "Text viewer", "End");
  // The clock goes on until the new size is there, but far less than the second after which Follow asks by itself.
  await expect(async () => {
    await app.passTime(10);
    expect(await text.lastRow()).toBe(hugeLine(last));
  }).toPass({ timeout: 5000 });

  writeText(HUGE, `${hugeLine(1)}\n${hugeLine(2)}\n`);
  await expect(async () => {
    await app.passTime(1000);
    await expect(app.viewers.noteOf(HUGE)).toHaveText("The file was started anew.", { timeout: 100 });
  }).toPass();
  await expect(app.viewers.textOf(HUGE)).toHaveText(`${hugeLine(1)}\n${hugeLine(2)}\n`);
  await text.button("Follow").click();
  await expect(app.viewers.noteOf(HUGE)).toBeHidden();
});

test("a large file that was changed says so, and Retry shows it at the same place", async ({ page }) => {
  const app = new FdashApp(page);
  const text = await view(app, page);
  await text.expectFirstLine(1);
  writeText(HUGE, `${"another text\n".repeat(300_000)}`);
  await app.viewers.pressInPage(HUGE, "Text viewer", "End");
  await expect(app.viewers.noteOf(HUGE)).toHaveText("The file has changed.");
  await expect(app.viewers.textOf(HUGE)).toContainText(hugeLine(1));
  await app.viewers.retryOf(HUGE).click();
  await expect(app.viewers.textOf(HUGE)).toContainText("another text");
  await expect(app.viewers.noteOf(HUGE)).toBeHidden();
});

test("line numbers are right after a jump, for wrapped lines too, and are not copied", async ({ page }) => {
  writeWideText();
  const app = new FdashApp(page);
  const text = await view(app, page, WIDE);
  await app.viewers.pressInPage(WIDE, "Text viewer", "Alt+n");
  await text.expectPressed("Line numbers", true);
  await text.expectNumbered();
  await text.dragBar(0.6);
  await text.drop();
  await text.expectPosition(50, 70);
  await text.expectNumbered();
  for (let step = 0; step < 5; step += 1) await app.mouse.wheelOver(text.text, -2500);
  await text.expectNumbered();
  await text.button("Wrap").click();
  await text.expectNumbered();
  await app.viewers.pressInPage(WIDE, "Text viewer", "End");
  await text.expectPosition(100);
  await text.expectNumbered();
  await app.viewers.pressInPage(WIDE, "Text viewer", "Control+a");
  await expect(text.selected).toHaveText(/^Only the loaded part/);
  expect(await text.copied()).toMatch(/^Line \d{6} of a huge file and words/);
});

test("Go to line goes there, says how many lines there are, and Escape closes only it", async ({ page }) => {
  const app = new FdashApp(page);
  const text = await view(app, page);
  await text.expectFirstLine(1);
  const panel = text.panel("Go to line");
  await app.viewers.pressInPage(HUGE, "Text viewer", "Control+g");
  await expect(panel.field).toBeFocused();
  await panel.field.fill("120 000");
  await panel.field.press("Enter");
  await expect(panel.row).toBeHidden();
  await text.expectFirstLine(120_000);
  await expect(text.text).toBeFocused();

  await text.button("Go to line").click();
  await panel.field.fill("999999");
  await panel.field.press("Enter");
  await expect(panel.outcome).toHaveText(/^The file has 150,00[01] lines\.$/);
  await text.expectPosition(100);
  await panel.field.fill("two");
  await panel.field.press("Enter");
  await expect(panel.outcome).toHaveText("Type the number of a line.");
  await panel.field.press("Escape");
  await expect(panel.row).toBeHidden();
  await expect(text.text).toBeFocused();
  await app.viewers.expectOpen(HUGE, "Text viewer");
  await app.viewers.pressInPage(HUGE, "Text viewer", "Escape");
  await app.viewers.expectClosed(HUGE);
});

test("Find goes through the matches of the whole file, counts them and selects the last one", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const text = await view(app, page);
  await text.expectFirstLine(1);
  const panel = text.panel("Find");
  await app.viewers.pressInPage(HUGE, "Text viewer", "Control+f");
  await expect(panel.field).toBeFocused();
  // One line has this.
  await panel.field.fill("LINE 077777");
  await expect(panel.outcome).toHaveText("Press Enter to search");
  await panel.field.press("Enter");
  await expect(panel.outcome).toHaveText("1 of 1");
  await text.expectLineSeen(77_777);
  await text.expectMarked({ current: ["Line 077777"], found: [] });

  await panel.button("Match case").click();
  await expect(panel.outcome).toHaveText("Not found");
  await panel.field.press("Alt+c");
  await expect(panel.outcome).toHaveText("1 of 1");

  await panel.field.fill("4999");
  await panel.field.press("Enter");
  // 18 lines with it are before the one shown.
  await expect(panel.outcome).toHaveText("19 of 35");
  await panel.field.press("Enter");
  await expect(panel.outcome).toHaveText("20 of 35");
  await panel.button("Next").click();
  await expect(panel.outcome).toHaveText("21 of 35");
  await panel.field.press("Shift+Enter");
  await expect(panel.outcome).toHaveText("20 of 35");
  await panel.button("Previous").click();
  await expect(panel.outcome).toHaveText("19 of 35");

  await panel.field.press("Escape");
  await expect(panel.row).toBeHidden();
  await expect(text.text).toBeFocused();
  expect(await text.copied()).toBe("4999");
  await text.expectMarked({ current: [], found: [] });
  await app.viewers.expectOpen(HUGE, "Text viewer");
});

test("a search that takes long says so and can be stopped", async ({ page }) => {
  const app = new FdashApp(page);
  const text = await view(app, page);
  await text.expectFirstLine(1);
  await app.stopTime();
  const held = await text.holdSearches();
  await text.button("Find").click();
  const panel = text.panel("Find");
  await panel.field.fill("150000");
  await panel.field.press("Enter");
  await expect(panel.button("Stop")).toBeHidden();
  await app.passTime(400);
  await expect(panel.outcome).toHaveText("Searching…");
  await panel.button("Stop").click();
  await expect(panel.outcome).toHaveText("Stopped");
  await expect(panel.button("Stop")).toBeHidden();
  await held.release();
  await panel.field.press("Enter");
  await app.passTime(50);
  await expect(panel.outcome).toHaveText("1 of 1");
  await text.expectLineSeen(HUGE_LINES);
});

test("a small file is searched while the reader types, and a match far to the side comes into view", async ({
  page,
}) => {
  const lines = Array.from({ length: 400 }, (_, index) => `${"wide ".repeat(100)}needle ${index + 1}`);
  writeText("small.txt", lines.join("\n"));
  const app = new FdashApp(page);
  const text = await view(app, page, "small.txt");
  await app.viewers.pressInPage("small.txt", "Text viewer", "Alt+z");
  await text.expectPressed("Wrap", false);
  await app.viewers.pressInPage("small.txt", "Text viewer", "Alt+n");
  await app.viewers.pressInPage("small.txt", "Text viewer", "Control+f");
  const panel = text.panel("Find");
  await panel.field.pressSequentially("needle 30");
  await expect(panel.outcome).toHaveText("1 of 11");
  await text.expectMarked({ current: ["needle 30"], found: [] });
  await panel.field.press("Enter");
  await expect(panel.outcome).toHaveText("2 of 11");
  await text.expectMarkInView("needle 30");
});

test("Follow goes to the end of a file that grew since it was opened, and stays there", async ({ page }) => {
  const app = new FdashApp(page);
  const text = await view(app, page);
  await text.expectFirstLine(1);
  let last = HUGE_LINES;
  const grow = (lines: number) => {
    const added = Array.from({ length: lines }, (_, index) => `${hugeLine(last + index + 1)}\n`);
    writeText(HUGE, added.join(""), "append");
    last += lines;
  };
  await app.stopTime();
  grow(3);
  await text.button("Follow").click();
  for (const lines of [1, 300, 1]) {
    await expect(async () => {
      await app.passTime(1000);
      expect(await text.lastRow()).toBe(hugeLine(last));
    }).toPass({ timeout: 10_000 });
    grow(lines);
  }
});

test("Find goes to a match in what was added since the file was opened", async ({ page }) => {
  const app = new FdashApp(page);
  const text = await view(app, page);
  await text.expectFirstLine(1);
  const added = Array.from({ length: 300_000 }, (_, index) => `${hugeLine(HUGE_LINES + index + 1)}\n`);
  writeText(HUGE, added.join(""), "append");
  await text.button("Find").click();
  const panel = text.panel("Find");
  await panel.field.fill("Line 440000");
  await panel.field.press("Enter");
  await expect(panel.outcome).toHaveText("1 of 1");
  await text.expectLineSeen(440_000);
  expect(await text.loadedCharacters()).toBeLessThan(512 * 1024);
});

test("every match in view is marked, however many there are", async ({ page }) => {
  const app = new FdashApp(page);
  const text = await view(app, page);
  await text.expectFirstLine(1);
  // Behind the 10,000 matches fdash tells at once.
  await app.viewers.pressInPage(HUGE, "Text viewer", "Control+g");
  const line = text.panel("Go to line");
  await line.field.fill("30000");
  await line.field.press("Enter");
  await text.expectFirstLine(30_000);
  await text.button("Find").click();
  const panel = text.panel("Find");
  await panel.field.fill("huge");
  await panel.field.press("Enter");
  await text.expectManyMarked("huge", 20);
});

test("Tab goes through the controls of Find, and from the text to the other panel", async ({ page }) => {
  const app = new FdashApp(page);
  const text = await view(app, page);
  await text.expectFirstLine(1);
  await text.button("Find").click();
  const panel = text.panel("Find");
  await expect(panel.field).toBeFocused();
  await panel.field.press("Tab");
  await expect(panel.button("Previous")).toBeFocused();
  await panel.button("Previous").press("Tab");
  await expect(panel.button("Next")).toBeFocused();
  await panel.button("Next").press("Shift+Tab");
  await panel.button("Previous").press("Shift+Tab");
  await expect(panel.field).toBeFocused();
  await panel.field.press("Escape");
  await expect(text.text).toBeFocused();
  await text.text.press("Tab");
  await expect(app.left.list).toBeFocused();
});
