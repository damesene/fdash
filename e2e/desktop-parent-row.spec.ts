import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PARENT_ROW } from "./pages/file-rows.ts";

/**
 * The parent row (owner decision 2026-12-20, brief 11.6): `..` first in every folder listing, a
 * root's own listing included; it opens the parent and never takes a mark or an action.
 */

async function openMovies(app: FdashApp): Promise<void> {
  await app.open();
  await app.left.expectFocused();
  await app.left.cursorTo("media");
  await app.press("Enter");
  await app.left.expectFolder("media");
  await app.left.expectCursor("Documents");
  await app.left.cursorTo("Movies");
  await app.press("Enter");
  await app.left.expectFolder("Movies");
}

test("is first in a folder and opens the parent with Enter and a double click; Backspace still works", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openMovies(app);
  await app.left.expectParentRowFirst();
  // A folder opens with the cursor on its first entry, not on the parent row.
  expect(await app.left.cursor()).not.toBe(PARENT_ROW);
  await app.press("Home");
  await app.left.expectCursor(PARENT_ROW);
  await app.press("Enter");
  await app.left.expectFolder("media");
  await app.left.expectCursor("Movies");
  await app.press("Enter");
  await app.left.expectFolder("Movies");
  await app.left.openWithDoubleClick(PARENT_ROW);
  await app.left.expectFolder("media");
  await app.left.expectCursor("Movies");
  await app.press("Enter", "Backspace");
  await app.left.expectFolder("media");
  await app.left.expectCursor("Movies");
});

test("a root's listing has it and it opens the roots overview, which has none", async ({ page }) => {
  const app = new FdashApp(page);
  await openMovies(app);
  await app.press("Backspace");
  await app.left.expectFolder("media");
  await expect(app.left.parentRow).toBeVisible();
  await app.left.openWithDoubleClick(PARENT_ROW);
  await app.left.expectFolder("Roots");
  await app.left.expectCursor("media");
  await expect(app.left.parentRow).toHaveCount(0);
});

test("takes no mark and no action: Insert, Select all, F5 and the status line skip it", async ({ page }) => {
  const app = new FdashApp(page);
  await openMovies(app);
  // The folder's name shows before its listing arrives: the rows and the status line agree once
  // the list is there (the parent row is not counted).
  await app.left.expectParentRowFirst();
  await expect
    .poll(async () => {
      const count = await app.left.rows.count();
      return count > 0 && (await app.left.status.textContent()) === `${count} items`;
    })
    .toBe(true);
  const items = await app.left.rows.count();
  await app.press("Home", "Insert");
  await expect(app.left.selectedRows).toHaveCount(0);
  await expect(app.left.parentRow).toHaveAttribute("aria-selected", "false");
  // F5 with the cursor on the parent row and nothing marked: no copy is offered.
  await app.press("Home");
  await app.left.expectCursor(PARENT_ROW);
  await expect(app.functionKey("Copy")).toBeDisabled();
  await app.press("F5");
  await expect(app.dialog("Copy")).toHaveCount(0);
  await app.press("Control+a");
  await expect(app.left.selectedRows).toHaveCount(items);
  await expect(app.left.parentRow).toHaveAttribute("aria-selected", "false");
  await expect(app.left.status).toContainText(`${items} of ${items} selected`);
});
