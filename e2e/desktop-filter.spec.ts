import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { FilterBar } from "./pages/filter-bar.ts";
import { WindowFocus } from "./pages/window-focus.ts";

/**
 * Type to filter (owner decision 2026-12-21, replacing quick search; the feature module `filter`):
 * typing in a file list narrows the active panel's listing, the query shows in an input at the
 * bottom of the panel and can be edited; Escape clears it. Hidden items are unmarked for good.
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
  // Enter goes on to the first row shown; the X closes the filter.
  await app.press("Enter");
  await app.left.expectFocused();
  await app.left.expectCursor("my folder");
  await filter.closeButton.click();
  await filter.expectClosed();
  await expect(app.left.rows).toHaveCount(8);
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

test("Select all and * act on the rows shown; * in the input is typed", async ({ page }) => {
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
  await filter.expectQuery("txt*");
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
