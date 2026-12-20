import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT, writeManyFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Multi-select on a phone after MiXplorer (owner decision 2026-12-20): a tap on a row's type icon
 * toggles it, a tap on the rest opens it, a long-press selects or extends the range; the selection
 * bar copies, cuts, deletes and renames; More holds Copy to and Move to; a selection can be
 * dragged onto a tab. Every result is checked on disk.
 */

const exists = (...parts: string[]) => existsSync(join(WORK_ROOT, ...parts));

test.beforeEach(() => {
  // src: a.txt, b.txt, c.txt and the folder inner/deep.txt; dst: c.txt (the work root's reset).
  mkdirSync(join(WORK_ROOT, "src", "inner"));
  writeFileSync(join(WORK_ROOT, "src", "inner", "deep.txt"), "deep");
});

async function openSrc(app: FdashApp): Promise<void> {
  await app.openSingle();
  await app.single.goTo("work:/src");
  await app.single.expectFolder("src");
}

test("folders and files selected by icon taps are copied and pasted into another folder", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.tapRowIcon("inner");
  await app.single.tapRowIcon("a.txt");
  await app.single.expectSelected(["inner", "a.txt"]);
  // Folders count but add no size.
  await app.single.expectSelectionSummary(2, "1 B");
  await app.single.action("Copy to clipboard");
  await app.single.goTo("work:/dst");
  await app.single.expectFolder("dst");
  await app.single.action("Paste");
  await expect(app.single.row("inner")).toBeVisible();
  await expect.poll(() => exists("dst", "inner", "deep.txt")).toBe(true);
  expect(readFileSync(join(WORK_ROOT, "dst", "a.txt"), "utf8")).toBe("A");
  expect(exists("src", "inner", "deep.txt") && exists("src", "a.txt")).toBe(true);
});

test("cut and paste moves the selection", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.tapRowIcon("b.txt");
  await app.single.tapRowIcon("inner");
  await app.single.action("Cut to clipboard");
  await app.single.goTo("work:/dst");
  await app.single.expectFolder("dst");
  await app.single.action("Paste");
  await expect.poll(() => exists("dst", "inner", "deep.txt") && exists("dst", "b.txt")).toBe(true);
  await expect.poll(() => exists("src", "b.txt") || exists("src", "inner")).toBe(false);
});

test("Copy to and Move to from the More menu pick the target in the folder picker", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.tapRowIcon("a.txt");
  await app.single.tapRowIcon("inner");
  await app.single.action("More actions");
  await app.menus.choose("More actions", "Copy to folder");
  await app.picker.open("Copy to folder", "Roots", "work");
  await app.picker.openFolder("Copy to folder", "dst");
  await app.picker.choose("Copy to folder");
  await app.fileDialog.confirm("Copy");
  await app.fileDialog.expectClosed("Copy");
  await expect.poll(() => exists("dst", "a.txt") && exists("dst", "inner", "deep.txt")).toBe(true);

  await app.single.tapRowIcon("b.txt");
  await app.single.action("More actions");
  await app.menus.choose("More actions", "Move to folder");
  await app.picker.open("Move to folder", "Roots", "work");
  await app.picker.openFolder("Move to folder", "dst");
  await app.picker.choose("Move to folder");
  await app.fileDialog.confirm("Move");
  await app.fileDialog.expectClosed("Move");
  await expect.poll(() => exists("dst", "b.txt")).toBe(true);
  await expect.poll(() => exists("src", "b.txt")).toBe(false);
});

test("Delete asks first, then deletes the selection", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.tapRowIcon("a.txt");
  await app.single.tapRowIcon("inner");
  await app.single.action("Delete");
  await app.fileDialog.expectOpen("Delete");
  expect(exists("src", "a.txt")).toBe(true);
  await app.fileDialog.confirm("Delete");
  await app.fileDialog.expectClosed("Delete");
  await expect.poll(() => exists("src", "a.txt") || exists("src", "inner")).toBe(false);
  expect(exists("src", "b.txt")).toBe(true);
});

test("Rename works on a single selected item", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.tapRowIcon("b.txt");
  await app.single.action("Rename");
  await app.fileDialog.fillName("Rename", "renamed.txt");
  await app.fileDialog.confirm("Rename");
  await app.fileDialog.expectClosed("Rename");
  await expect.poll(() => exists("src", "renamed.txt")).toBe(true);
  expect(exists("src", "b.txt")).toBe(false);
});

test("a tap on a name opens a folder during selection and ends the old folder's selection", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.tapRowIcon("a.txt");
  await app.single.expectSelected(["a.txt"]);
  await app.single.tapRow("inner");
  await app.single.expectFolder("inner");
  await app.single.expectSelected([]);
  await expect(app.single.row("deep.txt")).toBeVisible();
});

test("a selection dragged onto a tab is copied or moved there", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("work:/dst");
  await app.single.expectFolder("dst");
  await app.single.newTab();
  await app.single.goTo("work:/src");
  await app.single.expectFolder("src");

  await app.single.tapRowIcon("a.txt");
  await app.single.tapRowIcon("inner");
  await app.single.dragRowToTab("inner", "dst");
  await app.fileDialog.confirm("Copy or move", "Copy here");
  await app.fileDialog.expectClosed("Copy or move");
  await expect.poll(() => exists("dst", "a.txt") && exists("dst", "inner", "deep.txt")).toBe(true);
  expect(exists("src", "a.txt")).toBe(true);

  await app.single.tapRowIcon("b.txt");
  await app.single.dragRowToTab("b.txt", "dst");
  await app.fileDialog.confirm("Copy or move", "Move here");
  await app.fileDialog.expectClosed("Copy or move");
  await expect.poll(() => exists("dst", "b.txt")).toBe(true);
  await expect.poll(() => exists("src", "b.txt")).toBe(false);
});

test.describe("a folder of 5000 entries", () => {
  test.beforeEach(() => {
    writeManyFiles("huge", 5000);
  });

  test("keeps the selection across scrolling, extends ranges, selects all and inverts", async ({ page }) => {
    const app = new FdashApp(page);
    await app.openSingle();
    await app.single.goTo("work:/huge");
    await app.single.expectFolder("huge");

    const first = await app.single.shownRow(1);
    await app.single.tapRowIcon(first.name);
    await app.single.scrollListDown();
    await app.single.scrollListDown();
    const second = await app.single.shownRow(-2);
    expect(second.position, "the list scrolled").toBeGreaterThan(first.position + 20);
    await app.single.tapRowIcon(second.name);
    await app.single.expectSelectedCount(2);

    // A long-press on another item selects the range from the last item touched.
    const third = await app.single.shownRow(1);
    await app.single.longPressRow(third.name);
    await app.single.expectSelectedCount(2 + (second.position - third.position));

    await app.single.chooseFromSelectionMenu("Select all");
    await app.single.expectSelectedCount(5000);
    await app.single.chooseFromSelectionMenu("Invert selection");
    await app.single.expectSelected([]);
    await app.single.tapRowIcon(third.name);
    await app.single.chooseFromSelectionMenu("Invert selection");
    await app.single.expectSelectedCount(4999);
  });
});
