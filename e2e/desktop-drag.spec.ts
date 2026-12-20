import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Drag to tab and to the other panel (brief 11.5, 11.6): dropping a selection opens the action
 * dialog with "Copy here" and "Move here".
 */

const read = (path: string) => readFileSync(join(WORK_ROOT, path), "utf8");

async function openWork(app: FdashApp): Promise<void> {
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
}

test("drags the selection onto the other panel and copies it there", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  // A plain click only moves the cursor (Total Commander mouse); Ctrl+click marks.
  await app.left.click("a.txt", ["Control"]);
  await app.left.click("b.txt", ["Control"]);
  await expect(app.left.selectedRows).toHaveCount(2);
  await app.left.dragRowTo("b.txt", app.right.list);
  await app.fileDialog.expectOpen("Copy or move");
  await app.fileDialog.confirm("Copy or move", "Copy here");
  await app.fileDialog.expectClosed("Copy or move");
  await expect(app.right.row("a.txt")).toBeVisible();
  await expect(app.right.row("b.txt")).toBeVisible();
  expect(read("dst/a.txt")).toBe("A");
  expect(existsSync(join(WORK_ROOT, "src", "a.txt"))).toBe(true);
});

test("drags a row onto a tab header of the other panel and moves it into that tab's folder", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  // A second tab on the right shows the work root; the first one keeps dst.
  await app.right.tab("dst").click();
  await app.press("Alt+t");
  await app.right.goTo("/work");
  await app.right.expectFolder("work");
  await expect(app.right.tabs).toHaveCount(2);

  await app.left.dragRowTo("c.txt", app.right.tab("dst"));
  await app.fileDialog.expectOpen("Copy or move");
  await app.fileDialog.confirm("Copy or move", "Move here");
  await app.fileDialog.expectClosed("Copy or move");
  // dst/c.txt existed: the job asks, and overwriting replaces it.
  await app.conflict.answer("Overwrite");
  await expect(app.left.row("c.txt")).toBeHidden();
  await expect.poll(() => read("dst/c.txt")).toBe("C");
});

test("a drop where the items are does nothing, and Escape closes the action dialog", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.dragRowTo("a.txt", app.left.row("c.txt"));
  await app.fileDialog.expectClosed("Copy or move");
  await app.left.dragRowTo("a.txt", app.right.list);
  await app.fileDialog.expectOpen("Copy or move");
  await app.press("Escape");
  await app.fileDialog.expectClosed("Copy or move");
  expect(existsSync(join(WORK_ROOT, "dst", "a.txt"))).toBe(false);
});

test("a drag that starts on empty list space drags nothing, whatever was clicked before (W-1)", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.click("a.txt");
  await app.left.dragBlankSpaceTo(app.right.list);
  // Something that surely follows the drop: the dialog of F7 opens, Copy or move did not.
  await app.press("F7");
  await app.fileDialog.expectOpen("New folder");
  await app.fileDialog.expectClosed("Copy or move");
});
