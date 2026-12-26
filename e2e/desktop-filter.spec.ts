import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT, writeManyFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { FilterBar } from "./pages/filter-bar.ts";
import { ListScrollbar } from "./pages/list-scrollbar.ts";
import { pressWithoutCode } from "./pages/press-without-code.ts";
import { WindowFocus } from "./pages/window-focus.ts";

/**
 * Type to filter (owner decision 2026-12-21, replacing quick search; the feature module `filter`):
 * typing in a file list narrows the active panel's listing, the query shows in an input at the
 * bottom of the panel and can be edited; Escape clears it, from the input and from the list. Enter, Up
 * and Down in the input act on the cursor in the list (owner decision 2026-12-24). Hidden items are unmarked for good.
 */

const FOLDERS = ["FoLdEr", "my folder", "my_folder", "my-folder", "MyFolder"];
const FILES = ["alpha.txt", "notes.txt", "readme.md"];

/** `/work/filter`: five folders whose names have words, and three files. */
function makeFilterFolder(): void {
  for (const name of FOLDERS) mkdirSync(join(WORK_ROOT, "filter", name), { recursive: true });
  for (const name of FILES) writeFileSync(join(WORK_ROOT, "filter", name), name);
}

async function openFilterFolder(page: import("@playwright/test").Page) {
  makeFilterFolder();
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/filter");
  await app.left.expectFolder("filter");
  await expect(app.left.rows).toHaveCount(8);
  await app.left.list.focus();
  return { app, filter: new FilterBar(page, app.left.region) };
}

test("typing in the list filters it; the input shows the query, can be edited, and Escape clears it", async ({
  page,
}) => {
  const { app, filter } = await openFilterFolder(page);
  await filter.typeInList("OLD");
  // Any part of a name, case ignored.
  await expect(app.left.rows).toHaveCount(5);
  await expect(app.left.row("alpha.txt")).toHaveCount(0);
  await expect(app.left.parentRow).toBeVisible();
  await expect(app.left.status).toHaveText("5 of 8 items");

  await filter.edit("note");
  await expect(app.left.rows).toHaveCount(1);
  await expect(app.left.row("notes.txt")).toBeVisible();
  await app.left.expectCursor("notes.txt");

  await app.press("Escape");
  await filter.expectClosed();
  await expect(app.left.rows).toHaveCount(8);
  await app.left.expectFocused();
  await expect(app.left.status).toHaveText("8 items");
});

test('"m f" finds the words m and f in order: MyFolder, my-folder, my folder, my_folder', async ({
  page,
}) => {
  const { app, filter } = await openFilterFolder(page);
  await filter.typeInList("m f");
  await expect(app.left.rows).toHaveCount(4);
  for (const name of ["MyFolder", "my-folder", "my folder", "my_folder"])
    await expect(app.left.row(name)).toBeVisible();
  await expect(app.left.row("FoLdEr")).toHaveCount(0);
  // The cursor's row is hidden, so it went to the first row shown; the X closes the filter.
  await app.left.expectCursor("my folder");
  await filter.closeButton.click();
  await filter.expectClosed();
  await expect(app.left.rows).toHaveCount(8);
});

test("Enter in the input opens the folder under the cursor, not the first match", async ({ page }) => {
  const { app, filter } = await openFilterFolder(page);
  const enters = [
    () => app.press("Enter"),
    () => app.press("NumpadEnter"),
    () => pressWithoutCode(page, "Enter"),
  ];
  for (const enter of enters) {
    await app.left.cursorTo("my_folder");
    await filter.typeInList("old");
    await expect(app.left.rows).toHaveCount(5);
    await app.left.expectCursor("my_folder");
    await enter();
    // The filter ends with the folder; the list of the new one has the focus.
    await app.left.expectFolder("my_folder");
    await filter.expectClosed();
    await app.left.expectFocused();
    await app.press("Backspace");
    await app.left.expectFolder("filter");
    await expect(app.left.rows).toHaveCount(8);
  }
});

test("Enter in the input opens a file in its viewer; closing it returns to the filtered list", async ({
  page,
}) => {
  const { app, filter } = await openFilterFolder(page);
  await app.left.cursorTo("notes.txt");
  await filter.typeInList("txt");
  await app.press("Enter");
  await app.viewers.expectOpen("notes.txt", "Text viewer");
  await app.viewers.pressInPage("notes.txt", "Text viewer", "Escape");
  await app.viewers.expectClosed("notes.txt");
  await app.left.expectFocused();
  await filter.expectQuery("txt");
  await app.left.expectCursor("notes.txt");
});

test("Down and Up in the input move the cursor by one row and go to the list", async ({ page }) => {
  const { app, filter } = await openFilterFolder(page);
  await app.left.cursorTo("my-folder");
  await filter.typeInList("old");
  await expect(app.left.rows).toHaveCount(5);
  const names = await app.left.rowNames();
  const at = names.indexOf("my-folder");
  await app.press("ArrowDown");
  await app.left.expectFocused();
  await app.left.expectCursor(names[at + 1] ?? "");
  await filter.input.focus();
  await app.press("ArrowUp");
  await app.left.expectFocused();
  await app.left.expectCursor("my-folder");
});

test("typing with the cursor on the parent row goes to the first match; no match stays in the folder", async ({
  page,
}) => {
  const { app, filter } = await openFilterFolder(page);
  await app.press("Home");
  await filter.typeInList("txt");
  await expect(app.left.rows).toHaveCount(2);
  await app.left.expectCursor("alpha.txt");
  await filter.edit("zz");
  await expect(app.left.rows).toHaveCount(0);
  await app.press("Enter");
  await expect(filter.input).toBeFocused();
  await app.left.expectFolder("filter");
  await filter.edit("notes");
  await app.left.expectCursor("notes.txt");
});

test("Escape in the list closes the filter and keeps the marks; what is open over it takes Escape first", async ({
  page,
}) => {
  const { app, filter } = await openFilterFolder(page);
  await app.left.cursorTo("alpha.txt");
  await filter.typeInList("txt");
  await app.press("ArrowDown", "Insert");
  await app.left.expectSelected(["notes.txt"]);
  // A menu, a dialog and a rename close alone.
  await app.press("Shift+F10");
  await app.menus.expectOpen("File actions");
  await app.press("Escape");
  await app.menus.expectClosed("File actions");
  await filter.expectQuery("txt");
  await app.press("F5");
  await app.fileDialog.expectOpen("Copy");
  await app.press("Escape");
  await app.fileDialog.expectClosed("Copy");
  await filter.expectQuery("txt");
  await app.press("F2", "Escape");
  await app.left.expectFocused();
  await filter.expectQuery("txt");

  await app.press("Escape");
  await filter.expectClosed();
  await expect(app.left.rows).toHaveCount(8);
  await app.left.expectFocused();
  await app.left.expectSelected(["notes.txt"]);
});

test("items the filter hides are unmarked and stay unmarked when it is cleared", async ({ page }) => {
  const { app, filter } = await openFilterFolder(page);
  for (const name of FILES) await app.left.click(name, ["Control"]);
  await app.left.expectSelected(FILES);
  await app.left.list.focus();
  await filter.typeInList("txt");
  await app.left.expectSelected(["alpha.txt", "notes.txt"]);
  await app.press("Escape");
  await filter.expectClosed();
  await expect(app.left.rows).toHaveCount(8);
  await app.left.expectSelected(["alpha.txt", "notes.txt"]);
});

test("Select all and * act on the rows shown; * and / in the input are typed", async ({ page }) => {
  const { app, filter } = await openFilterFolder(page);
  await filter.typeInList("my");
  await app.press("ArrowDown");
  await app.left.expectFocused();
  await app.press("Control+a");
  await app.left.expectSelected(["MyFolder", "my-folder", "my folder", "my_folder"]);
  // * inverts the selection of the rows shown: nothing marked.
  await app.press("*");
  await app.left.expectSelected([]);
  await app.press("*");
  await app.left.expectSelected(["MyFolder", "my-folder", "my folder", "my_folder"]);
  await filter.closeButton.click();
  await expect(app.left.rows).toHaveCount(8);
  await app.left.expectSelected(["MyFolder", "my-folder", "my folder", "my_folder"]);

  await app.left.list.focus();
  await filter.typeInList("txt");
  await filter.input.press("*");
  await filter.input.press("/");
  await filter.expectQuery("txt*/");
  await expect(app.left.rows).toHaveCount(0);
});

test("a folder of 5,000 entries is filtered by the core while its listing has not arrived", async ({
  page,
}) => {
  const big = join(WORK_ROOT, "big");
  mkdirSync(big);
  for (let index = 0; index < 5000; index += 1) {
    writeFileSync(join(big, `file-${String(index).padStart(4, "0")}.txt`), "");
  }
  writeFileSync(join(big, "Needle in a haystack.txt"), "");
  const app = new FdashApp(page);
  await app.open();
  const filter = new FilterBar(page, app.left.region);
  const listings = await filter.holdWholeListings("/work/big");
  await app.left.goTo("/work/big");
  await app.left.expectFolder("big");
  await app.left.list.focus();
  await filter.typeInList("n h");
  await expect(app.left.rows).toHaveCount(1);
  await expect(app.left.row("Needle in a haystack.txt")).toBeVisible();
  await expect(app.left.status).toHaveText("1 matching item");
  expect(listings.filtered()).toContain("n h");

  await listings.release();
  await expect(app.left.status).toHaveText("1 of 5,001 items");
  await expect(app.left.rows).toHaveCount(1);
  await filter.edit("file-49");
  await expect(app.left.status).toHaveText("100 of 5,001 items");
});

test("the filter stays when coming back to the window loads the folder again", async ({ page }) => {
  const { app, filter } = await openFilterFolder(page);
  const focus = new WindowFocus(page);
  await filter.typeInList("old");
  await expect(app.left.rows).toHaveCount(5);
  await focus.lose();
  mkdirSync(join(WORK_ROOT, "filter", "older"));
  writeFileSync(join(WORK_ROOT, "filter", "zebra.txt"), "");
  await focus.regain();
  await expect(app.left.rows).toHaveCount(6);
  await filter.expectQuery("old");
  await expect(app.left.row("zebra.txt")).toBeHidden();
});

test("the scrollbar stands for the rows the filter leaves, and for all of them again after it", async ({
  page,
}) => {
  writeManyFiles("many", 3000);
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/many");
  await app.left.expectFolder("many");
  const filter = new FilterBar(page, app.left.region);
  const scrollbar = new ListScrollbar(app.left.list);
  await scrollbar.expectReal(3001);
  await scrollbar.dragTo(1);
  await scrollbar.expectAtEnd(3001);
  await app.left.list.focus();
  // Files 200 to 299 and 2000 to 2999, and the parent row.
  await filter.typeInList("file-2");
  await expect(app.left.status).toHaveText("1,100 of 3,000 items");
  await scrollbar.expectReal(1101);
  await scrollbar.dragTo(1);
  await scrollbar.expectAtEnd(1101);
  await app.press("Escape");
  await filter.expectClosed();
  await scrollbar.expectReal(3001);
});

test("filtering a list that was scrolled away from its cursor shows the cursor, and so does the end of it", async ({
  page,
}) => {
  writeManyFiles("many", 3000);
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/many");
  await app.left.expectFolder("many");
  const filter = new FilterBar(page, app.left.region);
  const scrollbar = new ListScrollbar(app.left.list);
  await scrollbar.dragTo(0.5);
  await scrollbar.expectReal(3001);
  await app.left.list.focus();
  await filter.typeInList("file-1");
  await expect(await app.left.cursorRow()).toBeInViewport();
  await scrollbar.dragTo(0.5);
  await expect(await app.left.cursorRow()).not.toBeInViewport();
  await app.press("Escape");
  await filter.expectClosed();
  await expect(await app.left.cursorRow()).toBeInViewport();
});
