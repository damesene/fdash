import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT, writeManyFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { ListScrollbar } from "./pages/list-scrollbar.ts";
import { setThumbnails } from "./pages/thumbnails-rows.ts";
import { WindowFocus } from "./pages/window-focus.ts";

/**
 * The scrollbar of a large folder stands for all its rows although only those in view are drawn (owner, 2026-12-26):
 * its thumb is as long, and where, as the rows on the screen are among all of them. Both layouts.
 */

const FILES = 3000;
/** With the parent row. */
const ROWS = FILES + 1;
const nameOf = (row: number) => (row === 0 ? "Parent folder" : `file-${String(row).padStart(3, "0")}.txt`);

async function openLarge(page: import("@playwright/test").Page): Promise<ListScrollbar> {
  writeManyFiles("many", FILES);
  const app = new FdashApp(page);
  await app.open();
  await app.any.goTo("/work/many", "many");
  return new ListScrollbar(await app.any.list());
}

test("the thumb is where the rows are, at the start, in the middle and at the end", async ({ page }) => {
  const scrollbar = await openLarge(page);
  await scrollbar.expectReal(ROWS);
  await scrollbar.dragTo(0.5);
  await scrollbar.expectReal(ROWS);
  expect(Math.abs((await scrollbar.topRow()) - ROWS / 2)).toBeLessThan(30);
  await scrollbar.dragTo(1);
  await scrollbar.expectAtEnd(ROWS);
  await scrollbar.expectReal(ROWS);
});

test("a list whose cursor is out of view keeps its place when its height, the theme or the thumbnails change", async ({
  page,
}) => {
  const scrollbar = await openLarge(page);
  const app = new FdashApp(page);
  await scrollbar.dragTo(0.5);
  await scrollbar.expectReal(ROWS);
  const row = await scrollbar.topRow();
  expect(row).toBeGreaterThan(1000);
  const expectPlace = async () => {
    await scrollbar.expectReal(ROWS);
    expect(await scrollbar.topRow()).toBe(row);
  };
  const size = page.viewportSize() ?? { width: 0, height: 0 };
  for (const height of [size.height - 150, size.height]) {
    const before = await scrollbar.viewHeight();
    await page.setViewportSize({ ...size, height });
    await scrollbar.expectOtherViewHeight(before);
    await expectPlace();
  }
  await app.openSettings();
  await app.settings.chooseTheme("Dark");
  await setThumbnails(app.settings, false);
  await app.settings.save();
  await expectPlace();
});

for (const { row, keys, top, wheel } of [
  { row: "first", keys: ["Home", "ArrowUp", "PageUp"], top: 0, wheel: 5000 },
  { row: "last", keys: ["End", "ArrowDown", "PageDown"], top: 1, wheel: -5000 },
]) {
  test(`a cursor key shows a cursor that stays on the ${row} row, scrolled away from it`, async ({
    page,
  }) => {
    const scrollbar = await openLarge(page);
    const app = new FdashApp(page);
    const list = await app.any.list();
    // All rows are there: the end of a first part is not the end.
    await scrollbar.expectReal(ROWS);
    await app.press(keys[0] ?? "");
    for (const key of keys) {
      await scrollbar.expectAt(top);
      await app.mouse.wheelOver(list, wheel);
      await expect.poll(() => scrollbar.topRow()).toBeGreaterThan(50);
      await expect.poll(() => scrollbar.topRow()).toBeLessThan(ROWS - 80);
      await scrollbar.expectReal(ROWS);
      await app.press(key);
    }
    await scrollbar.expectAt(top);
  });
}

test("every row says its own file, however the list is scrolled", async ({ page }) => {
  const scrollbar = await openLarge(page);
  const app = new FdashApp(page);
  const list = await app.any.list();
  await scrollbar.expectReal(ROWS);
  for (const wheel of [200, 5000, -200, 20_000, -5000, 100, -100]) {
    const before = await scrollbar.topRow();
    await app.mouse.wheelOver(list, wheel);
    await expect.poll(() => scrollbar.topRow()).not.toBe(before);
    await scrollbar.expectReal(ROWS);
    const names = await scrollbar.names();
    expect([...names.values()]).toEqual([...names.keys()].map(nameOf));
  }
});

test("the files in view stay when others come above them, and the cursor out of view with them", async ({
  page,
}) => {
  const scrollbar = await openLarge(page);
  const focus = new WindowFocus(page);
  await scrollbar.dragTo(0.5);
  await scrollbar.expectReal(ROWS);
  const row = await scrollbar.topRow();
  for (const [added, change] of [
    [1, () => writeFileSync(join(WORK_ROOT, "many", "aaa.txt"), "")],
    [0, () => rmSync(join(WORK_ROOT, "many", "aaa.txt"))],
  ] as const) {
    await focus.lose();
    change();
    await focus.regain();
    await scrollbar.expectReal(ROWS + added);
    expect(await scrollbar.topRow()).toBe(row + added);
    expect((await scrollbar.names()).get(row + added)).toBe(nameOf(row));
    await page.clock.runFor(10_000);
  }
});

test("the thumb follows a folder that was loaded again with other files", async ({ page }) => {
  const scrollbar = await openLarge(page);
  const focus = new WindowFocus(page);
  await scrollbar.dragTo(0.5);
  await scrollbar.expectReal(ROWS);
  const row = await scrollbar.topRow();

  await focus.lose();
  // They sort after all others.
  for (let index = 0; index < 500; index += 1)
    writeFileSync(join(WORK_ROOT, "many", `new-${1000 + index}.txt`), "");
  await focus.regain();
  await scrollbar.expectReal(ROWS + 500);
  expect(await scrollbar.topRow()).toBe(row);

  await scrollbar.dragTo(1);
  await scrollbar.expectAtEnd(ROWS + 500);
  // Coming back twice in a moment loads once.
  await page.clock.runFor(10_000);
  await focus.lose();
  for (let index = 0; index < 500; index += 1) rmSync(join(WORK_ROOT, "many", `new-${1000 + index}.txt`));
  await focus.regain();
  await scrollbar.expectReal(ROWS);
  await scrollbar.expectAtEnd(ROWS);
});
