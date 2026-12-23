import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMPUTER } from "./fixtures/run-folders.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Drag and drop with the mouse (brief 11.5, 11.6; owner decision 2026-12-20, Total Commander
 * style): a drop on a folder row, the parent row, the other panel or a tab copies there at once,
 * with Shift it moves; the drag image at the pointer says which, and the target row is framed.
 * Files dragged in from the computer are uploaded.
 */

const read = (path: string) => readFileSync(join(WORK_ROOT, path), "utf8");
const exists = (path: string) => existsSync(join(WORK_ROOT, path));

async function openWork(app: FdashApp): Promise<void> {
  // A folder to drop into on each side.
  mkdirSync(join(WORK_ROOT, "src", "inbox"));
  mkdirSync(join(WORK_ROOT, "dst", "inbox"));
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
}

test("drags the selection onto the other panel and copies it there at once", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  // A plain click only moves the cursor (Total Commander mouse); Ctrl+click marks.
  await app.left.click("a.txt", ["Control"]);
  await app.left.click("b.txt", ["Control"]);
  await expect(app.left.selectedRows).toHaveCount(2);
  const drag = await app.left.startDrag("b.txt");
  await drag.over(app.right.row("c.txt"));
  await drag.expectImage("Copy 2 items");
  await drag.drop();
  await expect(app.right.row("a.txt")).toBeVisible();
  await expect(app.right.row("b.txt")).toBeVisible();
  expect(read("dst/a.txt")).toBe("A");
  expect(exists("src/a.txt")).toBe(true);
  await app.fileDialog.expectClosed("Copy or move");
});

test("drops a file on a folder row of the same panel: framed while hovering, copied into it", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  const drag = await app.left.startDrag("a.txt");
  await drag.over(app.left.row("inbox"));
  await app.left.expectDropTargetRow("inbox");
  await drag.expectImage("Copy 1 item");
  await drag.drop();
  await expect.poll(() => exists("src/inbox/a.txt")).toBe(true);
  expect(exists("src/a.txt")).toBe(true);
  await app.left.expectNoDropTargetRow();
});

test("with Shift held the drag image turns to a move and the file moves; releasing Shift copies again", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  const drag = await app.left.startDrag("b.txt");
  await drag.over(app.left.row("inbox"));
  await drag.shift(true);
  await drag.expectImage("Move 1 item");
  await drag.shift(false);
  await drag.expectImage("Copy 1 item");
  await drag.shift(true);
  await drag.over(app.right.row("inbox"));
  await app.right.expectDropTargetRow("inbox");
  await drag.expectImage("Move 1 item");
  await drag.drop();
  await expect.poll(() => exists("dst/inbox/b.txt")).toBe(true);
  await expect.poll(() => exists("src/b.txt")).toBe(false);
  await expect(app.left.row("b.txt")).toBeHidden();
});

test("drops on a tab header of the other panel with Shift and moves into that tab's folder", async ({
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

  const drag = await app.left.startDrag("c.txt");
  await drag.shift(true);
  await drag.over(app.right.tab("dst"));
  await drag.expectImage("Move 1 item");
  await drag.drop();
  // dst/c.txt existed: the job asks, and overwriting replaces it.
  await app.conflict.answer("Overwrite");
  await expect(app.left.row("c.txt")).toBeHidden();
  await expect.poll(() => read("dst/c.txt")).toBe("C");
});

test("refuses a drop where the items are and a folder into itself; Escape cancels a drag", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  const same = await app.left.startDrag("a.txt");
  await same.over(app.left.row("c.txt"));
  await same.expectImage("Cannot drop here");
  await app.left.expectNoDropTargetRow();
  await same.drop();

  const itself = await app.left.startDrag("inbox");
  await itself.over(app.left.row("inbox"));
  await itself.expectImage("Cannot drop here");
  await app.left.expectNoDropTargetRow();
  await itself.drop();

  const cancelled = await app.left.startDrag("a.txt");
  await cancelled.over(app.right.row("inbox"));
  await app.right.expectDropTargetRow("inbox");
  await cancelled.press("Escape");
  await expect(cancelled.image(/./)).toHaveCount(0);
  await app.right.expectNoDropTargetRow();
  await cancelled.drop();
  // Escape went to the drag alone: the selection and the files are as they were.
  await app.press("F7");
  await app.fileDialog.expectOpen("New folder");
  expect(exists("src/inbox/inbox")).toBe(false);
  expect(exists("dst/inbox/a.txt")).toBe(false);
  expect(exists("src/a.txt")).toBe(true);
});

test("a drag that starts on empty list space drags nothing, whatever was clicked before (W-1)", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.click("a.txt");
  await app.left.dragBlankSpaceTo(app.right.list);
  // Something that surely follows the drop: the dialog of F7 opens, and nothing was copied.
  await app.press("F7");
  await app.fileDialog.expectOpen("New folder");
  expect(exists("dst/a.txt")).toBe(false);
});

test("uploads files dropped from the computer on the list, a folder row and the parent row", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.dropFiles(app.left.list, [{ name: "up.txt", content: "up" }]);
  await expect(app.left.row("up.txt")).toBeVisible();
  expect(read("src/up.txt")).toBe("up");

  await app.left.dropFiles(app.right.row("inbox"), [{ name: "in.txt", content: "in" }], () =>
    app.right.expectDropTargetRow("inbox"),
  );
  await expect.poll(() => exists("dst/inbox/in.txt")).toBe(true);

  await app.left.dropFiles(app.left.parentRow, [{ name: "top.txt", content: "top" }]);
  await expect.poll(() => exists("top.txt")).toBe(true);
});

test("uploads a folder dropped from the computer with its subfolders, an empty one too", async ({ page }) => {
  // A folder outside the roots, as on the user's computer.
  const computer = join(COMPUTER, "dropped");
  rmSync(computer, { recursive: true, force: true });
  mkdirSync(join(computer, "album", "2026"), { recursive: true });
  mkdirSync(join(computer, "album", "empty"));
  writeFileSync(join(computer, "album", "cover.jpg"), "cover");
  writeFileSync(join(computer, "album", "2026", "a.jpg"), "a");
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.dropFromDisk(app.left.list, [join(computer, "album")]);
  await expect.poll(() => exists("src/album/2026/a.jpg")).toBe(true);
  await expect.poll(() => exists("src/album/cover.jpg")).toBe(true);
  expect(read("src/album/2026/a.jpg")).toBe("a");
  expect(exists("src/album/empty")).toBe(true);
  await expect(app.left.row("album")).toBeVisible();
  // The whole tree is one upload job (ADR-0029).
  await app.jobs.open();
  await app.jobs.expectRows("Finished", ['Upload "album" to /work/src']);
  await app.jobs.expectStatus('Upload "album" to /work/src', "Done");
});

test("refuses files dropped on the roots overview, on a root row too", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.right.goTo("/");
  await app.right.expectFolder("Roots");
  await app.left.dropFiles(app.right.list, [{ name: "lost.txt", content: "lost" }]);
  // A root's row in the overview is refused too, though the root itself is writable (brief 11.5).
  await app.left.dropFiles(app.right.row("work"), [{ name: "on-root.txt", content: "lost" }], () =>
    app.right.expectNoDropTargetRow(),
  );
  // A drop that is allowed afterwards lands; the refused ones uploaded nothing anywhere.
  await app.left.dropFiles(app.left.list, [{ name: "kept.txt", content: "kept" }]);
  await expect(app.left.row("kept.txt")).toBeVisible();
  expect(exists("src/lost.txt")).toBe(false);
  expect(exists("lost.txt")).toBe(false);
  expect(exists("on-root.txt")).toBe(false);
});
